import "server-only";

import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";

import type { Estimate } from "@/lib/estimate";
import { tokenIsBad } from "@/lib/token";
import { setting } from "@/lib/upstream";

/** The one that may put payments in the queue: the daily replay job, by the name Kubernetes gives
 * it in its token (docs/decisions/0026). */
const SENDER = "system:serviceaccount:bankml:replay-fraud";
/** The token is made for the desk only. One for the Kubernetes API or for Azure is refused. */
const AUDIENCE = "credit-desk";

/** The request as the job sent it to /predict/fraud, with the card's number as text: it is longer
 * than JavaScript can count. */
export interface PaymentRequest {
  transaction_id: string;
  card_id: string;
  transaction: EarlierPayment & { lat: number; long: number };
  history: EarlierPayment[];
}

interface EarlierPayment {
  trans_date_trans_time: string;
  category: string;
  amt: number;
  merch_lat: number;
  merch_long: number;
}

export interface Delivery {
  request: PaymentRequest;
  estimate: Estimate;
}

let keys: { issuer: string; get: JWTVerifyGetKey } | undefined;

/** Whether the token was signed by the cluster, for the desk, for that one job. Throws when the
 * cluster's public keys cannot be read. */
export async function isFromReplay(authorization: string | null): Promise<boolean> {
  const token = /^Bearer (\S+)$/i.exec(authorization ?? "")?.[1];
  if (!token) return false;
  const issuer = setting("K3S_ISSUER");
  if (keys?.issuer !== issuer) {
    keys = { issuer, get: createRemoteJWKSet(new URL(`${issuer}/openid/v1/jwks`)) };
  }
  try {
    await jwtVerify(token, keys.get, {
      algorithms: ["RS256"],
      audience: AUDIENCE,
      issuer,
      subject: SENDER,
      requiredClaims: ["exp", "iat"],
      clockTolerance: 60,
    });
    return true;
  } catch (error) {
    if (tokenIsBad(error)) return false;
    throw error;
  }
}

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {};

const isNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && value >= min && value <= max;

const matches = (value: unknown, pattern: RegExp): value is string =>
  typeof value === "string" && pattern.test(value);

function earlierPayment(value: unknown): EarlierPayment | null {
  const { trans_date_trans_time, category, amt, merch_lat, merch_long } = fields(value);
  if (
    !matches(trans_date_trans_time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?$/) ||
    Number.isNaN(Date.parse(`${trans_date_trans_time}Z`)) ||
    !matches(category, /^[a-z_]{1,40}$/) ||
    !isNumber(amt, 0, 1e9) ||
    !isNumber(merch_lat, -90, 90) ||
    !isNumber(merch_long, -180, 180)
  ) {
    return null;
  }
  return { trans_date_trans_time, category, amt, merch_lat, merch_long };
}

/** Takes what is needed from a delivery, or null when something is missing or not as agreed. Any
 * other field is dropped, so an outcome sent by mistake never reaches the database. */
export function parseDelivery(body: unknown): Delivery | null {
  const { request, answer } = fields(body);
  const { transaction_id, card_id, transaction, history } = fields(request);
  const { lat, long } = fields(transaction);
  const payment = earlierPayment(transaction);
  if (
    !matches(transaction_id, /^[A-Za-z0-9_-]{1,64}$/) ||
    !matches(card_id, /^\d{4,19}$/) ||
    !payment ||
    !isNumber(lat, -90, 90) ||
    !isNumber(long, -180, 180) ||
    !Array.isArray(history) ||
    history.length > 5000
  ) {
    return null;
  }
  const earlier = history.map(earlierPayment);
  const estimate = parseEstimate(answer);
  if (!estimate || !earlier.every((one) => one !== null)) return null;
  return {
    request: { transaction_id, card_id, transaction: { ...payment, lat, long }, history: earlier },
    estimate,
  };
}

function parseEstimate(answer: unknown): Estimate | null {
  const { request_id, model_version, score, threshold, decision, reason_codes } = fields(answer);
  if (
    !matches(request_id, /^[\w-]{1,64}$/) ||
    !matches(model_version, /^[\w.-]{1,20}$/) ||
    !isNumber(score, 0, 1) ||
    !isNumber(threshold, 0, 1) ||
    // Only a payment the model stopped waits for a person.
    decision !== "flag" ||
    !Array.isArray(reason_codes) ||
    reason_codes.length < 1 ||
    reason_codes.length > 10
  ) {
    return null;
  }
  const reasons: Estimate["reasons"] = [];
  for (const code of reason_codes) {
    const { feature, shap_value } = fields(code);
    if (!matches(feature, /^\w{1,60}$/) || !isNumber(shap_value, -1e6, 1e6)) return null;
    reasons.push({ feature, weight: shap_value });
  }
  return { requestId: request_id, modelVersion: model_version, score, threshold, decision, reasons };
}
