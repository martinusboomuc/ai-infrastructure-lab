import "server-only";

import { setting, UpstreamError } from "@/lib/upstream";

const TTL_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 30_000;

/** A case in the request shape of the BankML API's /predict/credit. */
export interface CreditCase {
  applicant_id: number;
  applicant: Record<string, unknown>;
  [history: string]: unknown;
}

let cached: { at: number; cases: Map<string, CreditCase> } | null = null;

/** The request of one applicant, from the credit examples of the test bench (mlops ADR-0025).
 * The examples also hold each case's real outcome. It is dropped here, so no page can show it to
 * the person deciding. */
export async function getCase(applicantId: string): Promise<CreditCase | null> {
  if (!cached || Date.now() - cached.at > TTL_MS) {
    cached = { at: Date.now(), cases: await loadCases() };
  }
  return cached.cases.get(applicantId) ?? null;
}

export function clearCases() {
  cached = null;
}

async function loadCases(): Promise<Map<string, CreditCase>> {
  // The URL is a credential, so no error may repeat it.
  const url = setting("BANKML_EXAMPLES_URL_CREDIT");
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new UpstreamError("The case file could not be reached in Azure storage.");
  }
  if (!response.ok) {
    throw new UpstreamError(`The case file could not be read (HTTP ${response.status}).`);
  }
  try {
    const body = (await response.json()) as { examples: { id: string; request: CreditCase }[] };
    return new Map(body.examples.map((example) => [String(example.id), example.request]));
  } catch {
    throw new UpstreamError("The case file is not in the expected format.");
  }
}
