import "server-only";

import { type Application, isOutcome, isStage, type Stage, STAGES } from "@/lib/application";
import { setting, UpstreamError } from "@/lib/upstream";

const TEAM = "Credit applications";
const TIMEOUT_MS = 15_000;
const LIMIT = 500;

const FIELDS = [
  "partner_id",
  "stage_id",
  "create_date",
  "credit_applicant_id",
  "credit_decision",
  "credit_outcome",
  "credit_request_id",
  "credit_model_version",
  "credit_explanation",
  "credit_reviewer",
];

/** One call to Odoo's JSON-2 API, as the `credit-desk` user. */
async function call(method: string, params: Record<string, unknown>): Promise<unknown> {
  const url = `${setting("ODOO_URL").replace(/\/+$/, "")}/json/2/${method}`;
  const key = setting("ODOO_API_KEY");
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(params),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new UpstreamError("The CRM did not answer. Check that Odoo is running on k8s-01.");
  }
  if (response.status === 401) {
    throw new UpstreamError("The CRM refused the API key. It may have expired.");
  }
  if (!response.ok) {
    throw new UpstreamError(`The CRM refused the request (HTTP ${response.status}).`);
  }
  try {
    return await response.json();
  } catch {
    throw new UpstreamError("The CRM sent an answer that could not be read.");
  }
}

/** Odoo sends `false` for an empty field, whatever its type. */
function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** A many2one field is `[id, display name]`. */
function label(value: unknown): string | null {
  return Array.isArray(value) ? text(value[1]) : null;
}

/** Odoo sends UTC without a zone: "2026-12-22 20:10:00". */
function utc(value: string): string {
  return `${value.replace(" ", "T")}Z`;
}

export function parseApplication(record: Record<string, unknown>): Application | null {
  const applicantId = text(record.credit_applicant_id);
  const stage = label(record.stage_id);
  const created = text(record.create_date);
  if (typeof record.id !== "number" || !applicantId || !stage || !isStage(stage) || !created) {
    return null;
  }
  const decision = record.credit_decision;
  return {
    id: record.id,
    applicantId,
    name: label(record.partner_id) ?? "Unknown applicant",
    contactId: Array.isArray(record.partner_id) ? Number(record.partner_id[0]) : null,
    stage,
    receivedAt: utc(created),
    decision: decision === "flag" || decision === "pass" ? decision : null,
    outcome: isOutcome(record.credit_outcome) ? record.credit_outcome : null,
    requestId: text(record.credit_request_id),
    modelVersion: text(record.credit_model_version),
    explanation: text(record.credit_explanation),
    reviewer: text(record.credit_reviewer),
  };
}

async function read(
  fields: string[],
  domain: unknown[],
  limit: number,
): Promise<Record<string, unknown>[]> {
  const records = await call("crm.lead/search_read", {
    // Every query is limited to the credit team, so other opportunities are never shown.
    domain: [["team_id.name", "=", TEAM], ["credit_applicant_id", "!=", false], ...domain],
    fields,
    order: "create_date asc, id asc",
    limit,
  });
  if (!Array.isArray(records)) {
    throw new UpstreamError("The CRM sent an answer that could not be read.");
  }
  return records;
}

async function search(domain: unknown[], limit: number): Promise<Application[]> {
  const records = await read(FIELDS, domain, limit);
  return records.map(parseApplication).filter((application) => application !== null);
}

export async function listApplications(): Promise<Application[]> {
  return search([], LIMIT);
}

export interface StageNumbers {
  count: number;
  /** When the oldest of them was received. */
  oldest: string | null;
}

/** How many applications are in each stage. Asks the CRM for nothing that says whose they are. */
export async function numbersByStage(): Promise<Record<Stage, StageNumbers>> {
  const records = await read(["stage_id", "create_date"], [], LIMIT);
  const numbers = Object.fromEntries(
    STAGES.map((stage) => [stage, { count: 0, oldest: null }]),
  ) as Record<Stage, StageNumbers>;
  for (const record of records) {
    const stage = label(record.stage_id);
    if (!isStage(stage)) continue;
    const created = text(record.create_date);
    numbers[stage].count += 1;
    // The CRM sends the oldest first.
    numbers[stage].oldest ??= created && utc(created);
  }
  return numbers;
}

export async function getApplication(id: number): Promise<Application | null> {
  const [application] = await search([["id", "=", id]], 1);
  return application ?? null;
}

export interface DecisionRecord {
  credit_request_id: string;
  credit_decision: "flag" | "pass";
  credit_outcome: "granted" | "declined";
  credit_model_version: string;
  credit_explanation: string;
  credit_reviewer: string;
}

/** Moves an application to a stage and, with it in the same write, stores the decision. */
export async function moveTo(id: number, stage: Stage, decision?: DecisionRecord): Promise<void> {
  const stages = await call("crm.stage/search_read", {
    domain: [["name", "=", stage], ["team_ids.name", "=", TEAM]],
    fields: ["id"],
    limit: 2,
  });
  if (!Array.isArray(stages) || stages.length !== 1) {
    throw new UpstreamError(`The CRM does not have one stage named ${stage} for the credit team.`);
  }
  await call("crm.lead/write", { ids: [id], vals: { stage_id: stages[0].id, ...decision } });
}

export async function getContactEmail(contactId: number): Promise<string | null> {
  const contacts = await call("res.partner/search_read", {
    domain: [["id", "=", contactId]],
    fields: ["email"],
    limit: 1,
  });
  return Array.isArray(contacts) && contacts.length === 1 ? text(contacts[0].email) : null;
}

export function countByStage(applications: Application[]): Record<Stage, number> {
  const counts: Record<Stage, number> = { New: 0, Scored: 0, Decided: 0, "Letter sent": 0 };
  for (const application of applications) counts[application.stage] += 1;
  return counts;
}
