import "server-only";

import type { ModelDecision } from "@/lib/application";
import type { CreditCase } from "@/lib/cases";
import { setting, UpstreamError } from "@/lib/upstream";

// The API scales to zero, and a cold start loads both models before it answers.
const PREDICT_TIMEOUT_MS = 120_000;
const TIMEOUT_MS = 60_000;

export interface Prediction {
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
  factors: { feature: string; direction: "towards_flag" | "towards_pass"; explanation: string }[];
}

async function post<T>(path: string, body: unknown, timeout: number): Promise<T> {
  const url = `${setting("BANKML_API_URL").replace(/\/+$/, "")}${path}`;
  const key = setting("BANKML_API_KEY");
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
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new UpstreamError("BankML did not answer. It may be starting: try again in a minute.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new UpstreamError("BankML refused the Credit desk's key.");
  }
  if (!response.ok) {
    if (path.startsWith("/explain/") && response.status === 502) {
      throw new UpstreamError(
        "BankML has no usable explanation: the draft failed its checks or the language model did not answer. Try again.",
      );
    }
    throw new UpstreamError(`BankML refused the request (HTTP ${response.status}).`);
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new UpstreamError("BankML sent an answer that could not be read.");
  }
}

export function predict(creditCase: CreditCase): Promise<Prediction> {
  return post("/predict/credit", creditCase, PREDICT_TIMEOUT_MS);
}

export function explain(prediction: Prediction): Promise<Explanation> {
  const { request_id, model_version, decision, reason_codes } = prediction;
  return post("/explain/credit", { request_id, model_version, decision, reason_codes }, TIMEOUT_MS);
}

export async function recordReview(
  explanationId: string,
  review: { outcome: "approved" | "rejected"; reviewer: string; note: string },
): Promise<void> {
  await post(`/explanations/credit/${encodeURIComponent(explanationId)}/review`, review, TIMEOUT_MS);
}
