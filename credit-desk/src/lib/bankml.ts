import "server-only";

import type { Area } from "@/lib/auth";
import type { CreditCase } from "@/lib/cases";
import type { Estimate, ModelDecision } from "@/lib/estimate";
import { setting, UpstreamError } from "@/lib/upstream";

const TIMEOUT_MS = 60_000;
// The API scales to zero. A start has taken 152 s, most of it to fetch the image, and the ingress
// gives up on a request after 240 s. So the desk waits on /health and only then sends a case.
const WAKE_LIMIT_MS = 5 * 60_000;
const LOOK_TIMEOUT_MS = 10_000;
const LOOK_EVERY_MS = 2_000;

interface Answer {
  request_id: string;
  model_version: string;
  score: number;
  threshold: number;
  decision: ModelDecision;
  reason_codes: { feature: string; shap_value: number }[];
}

export interface Explanation {
  explanation_id: string;
  summary: string;
}

const address = (path: string) => `${setting("BANKML_API_URL").replace(/\/+$/, "")}${path}`;

/** One look at whether the API is awake. A look that is given up on still starts it. */
async function isAwake(): Promise<boolean> {
  const url = address("/health");
  try {
    const signal = AbortSignal.timeout(LOOK_TIMEOUT_MS);
    return (await fetch(url, { cache: "no-store", signal })).ok;
  } catch {
    return false;
  }
}

/** Starts the API without waiting, when a person opens a case that will need it. */
export function wake(): void {
  isAwake().catch(() => {});
}

async function awake(): Promise<void> {
  const limit = Date.now() + WAKE_LIMIT_MS;
  while (!(await isAwake())) {
    if (Date.now() >= limit) {
      throw new UpstreamError("The model did not start in five minutes.");
    }
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const url = address(path);
  const key = setting("BANKML_API_KEY");
  await awake();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        // Held-out test cases, not new applicants: drift must not count them (ADR-0018).
        "X-Traffic-Source": "test",
      },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new UpstreamError("The model's service stopped answering. Try again in a minute.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new UpstreamError("The model's service refused the desk's key.");
  }
  if (!response.ok) {
    if (path.startsWith("/explain/") && response.status === 502) {
      throw new UpstreamError(
        "There is no usable draft: it failed its checks, or the language model did not answer. Try again.",
      );
    }
    throw new UpstreamError(`The model's service refused the request (HTTP ${response.status}).`);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new UpstreamError("The model's service sent an answer that could not be read.");
  }
}

export async function predict(creditCase: CreditCase): Promise<Estimate> {
  const answer = await post<Answer>("/predict/credit", creditCase);
  return {
    requestId: answer.request_id,
    modelVersion: answer.model_version,
    score: answer.score,
    threshold: answer.threshold,
    decision: answer.decision,
    reasons: answer.reason_codes.map((code) => ({ feature: code.feature, weight: code.shap_value })),
  };
}

/** Asks for the reasons in words. The language model never sees the chance or a value. */
export function explain(area: Area, estimate: Estimate): Promise<Explanation> {
  return post(`/explain/${area}`, {
    request_id: estimate.requestId,
    model_version: estimate.modelVersion,
    decision: estimate.decision,
    reason_codes: estimate.reasons.map(({ feature, weight }) => ({ feature, shap_value: weight })),
  });
}

export async function recordReview(
  area: Area,
  explanationId: string,
  review: { outcome: "approved" | "rejected"; reviewer: string; note: string },
): Promise<void> {
  await post(`/explanations/${area}/${encodeURIComponent(explanationId)}/review`, review);
}
