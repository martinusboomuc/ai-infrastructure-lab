import "server-only";

import { query } from "@/lib/db";
import type { Draft, Estimate } from "@/lib/estimate";

/** The desk's own work on an application (see schema.ts). */
export interface CreditWork {
  estimate: Estimate | null;
  draft: Draft | null;
  /** The review BankML has already stored, so trying again after a CRM error does not repeat it. */
  recordedReview: string | null;
  reviewedAt: Date | null;
  letterSentAt: Date | null;
  letterError: string | null;
}

const COLUMNS: Record<keyof CreditWork, string> = {
  estimate: "estimate",
  draft: "draft",
  recordedReview: "recorded_review",
  reviewedAt: "reviewed_at",
  letterSentAt: "letter_sent_at",
  letterError: "letter_error",
};

const FIELDS = Object.entries(COLUMNS)
  .map(([name, column]) => `${column} AS "${name}"`)
  .join(", ");

const NOTHING: CreditWork = {
  estimate: null,
  draft: null,
  recordedReview: null,
  reviewedAt: null,
  letterSentAt: null,
  letterError: null,
};

export async function creditWork(id: number): Promise<CreditWork> {
  const [row] = await query<CreditWork>(
    `SELECT ${FIELDS} FROM credit_cases WHERE application_id = $1`,
    [id],
  );
  return row ?? NOTHING;
}

export async function saveCreditWork(id: number, changes: Partial<CreditWork>): Promise<void> {
  const names = Object.keys(changes) as (keyof CreditWork)[];
  const columns = names.map((name) => COLUMNS[name]);
  const values = names.map((name) => {
    const value = changes[name];
    return value && (name === "estimate" || name === "draft") ? JSON.stringify(value) : value;
  });
  await query(
    `INSERT INTO credit_cases (application_id, ${columns.join(", ")})
     VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(", ")})
     ON CONFLICT (application_id) DO UPDATE
     SET ${columns.map((column) => `${column} = excluded.${column}`).join(", ")}`,
    [id, ...values],
  );
}

/** The chances to draw in the queue, by application. */
export async function creditScores(): Promise<Map<number, number>> {
  const rows = await query<{ id: number; score: number }>(
    `SELECT application_id AS id, (estimate->>'score')::float8 AS score
     FROM credit_cases WHERE estimate IS NOT NULL`,
  );
  return new Map(rows.map(({ id, score }) => [id, score]));
}
