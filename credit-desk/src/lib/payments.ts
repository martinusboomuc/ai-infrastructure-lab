import "server-only";

import { query } from "@/lib/db";
import type { Draft, Estimate } from "@/lib/estimate";
import type { Delivery, PaymentRequest } from "@/lib/delivery";
import { spending } from "@/lib/spending";

export const OUTCOMES = ["released", "blocked"] as const;
export type PaymentOutcome = (typeof OUTCOMES)[number];

export function isPaymentOutcome(value: unknown): value is PaymentOutcome {
  return OUTCOMES.includes(value as PaymentOutcome);
}

/** Where a payment is: still waiting, or what was decided. */
export type PaymentState = "waiting" | PaymentOutcome;

/** A payment in the queue. */
export interface PaymentRow {
  id: string;
  receivedAt: Date;
  amount: number;
  category: string;
  cardEnding: string;
  /** See spending.ts. */
  spending: number[];
  score: number;
  reviewer: string | null;
  decidedAt: Date | null;
}

export interface Payment {
  id: string;
  receivedAt: Date;
  request: PaymentRequest;
  cardEnding: string;
  estimate: Estimate;
  draft: Draft | null;
  recordedReview: string | null;
  outcome: PaymentOutcome | null;
  reasons: string | null;
  reviewer: string | null;
  decidedAt: Date | null;
}

/** Adds a stopped payment to the queue. False when it is already there or already decided. */
export async function addPayment({ request, estimate }: Delivery): Promise<boolean> {
  const { category, amt } = request.transaction;
  const added = await query(
    `INSERT INTO payments
       (transaction_id, request, amount, category, card_ending, spending, estimate)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (transaction_id) DO NOTHING
     RETURNING transaction_id`,
    [
      request.transaction_id,
      JSON.stringify(request),
      amt,
      category,
      request.card_id.slice(-4),
      JSON.stringify(spending(request)),
      JSON.stringify(estimate),
    ],
  );
  return added.length === 1;
}

const LIMIT = 100;

/** Waiting: the largest first. Decided: the latest first. At most 100. */
export async function listPayments(state: PaymentState): Promise<PaymentRow[]> {
  const waiting = state === "waiting";
  return query<PaymentRow>(
    `SELECT transaction_id AS id, received_at AS "receivedAt", amount, category,
            card_ending AS "cardEnding", spending, (estimate->>'score')::float8 AS score,
            reviewer, decided_at AS "decidedAt"
     FROM payments
     WHERE ${waiting ? "outcome IS NULL" : "outcome = $1"}
     ORDER BY ${waiting ? "amount DESC" : "decided_at DESC"}, transaction_id
     LIMIT ${LIMIT}`,
    waiting ? [] : [state],
  );
}

export interface PaymentNumbers {
  counts: Record<PaymentState, number>;
  /** When the one that waits longest came in. */
  oldest: Date | null;
  lastArrival: Date | null;
}

export async function paymentNumbers(): Promise<PaymentNumbers> {
  const [row] = await query<PaymentNumbers["counts"] & Omit<PaymentNumbers, "counts">>(
    `SELECT count(*) FILTER (WHERE outcome IS NULL)::int AS waiting,
            count(*) FILTER (WHERE outcome = 'released')::int AS released,
            count(*) FILTER (WHERE outcome = 'blocked')::int AS blocked,
            min(received_at) FILTER (WHERE outcome IS NULL) AS oldest,
            max(received_at) AS "lastArrival"
     FROM payments`,
  );
  const { oldest, lastArrival, ...counts } = row!;
  return { counts, oldest, lastArrival };
}

export async function getPayment(id: string): Promise<Payment | null> {
  const [payment] = await query<Payment>(
    `SELECT transaction_id AS id, received_at AS "receivedAt", request,
            card_ending AS "cardEnding", estimate, draft, recorded_review AS "recordedReview",
            outcome, reasons, reviewer, decided_at AS "decidedAt"
     FROM payments WHERE transaction_id = $1`,
    [id],
  );
  return payment ?? null;
}

export async function saveDraft(id: string, draft: Draft | null): Promise<void> {
  await query(
    `UPDATE payments SET draft = $2, recorded_review = NULL
     WHERE transaction_id = $1 AND outcome IS NULL`,
    [id, draft && JSON.stringify(draft)],
  );
}

export async function saveReview(id: string, recordedReview: string): Promise<void> {
  await query("UPDATE payments SET recorded_review = $2 WHERE transaction_id = $1", [
    id,
    recordedReview,
  ]);
}

/** False when somebody else decided it first. */
export async function saveDecision(
  id: string,
  decision: { outcome: PaymentOutcome; reasons: string; reviewer: string },
): Promise<boolean> {
  const saved = await query(
    `UPDATE payments SET outcome = $2, reasons = $3, reviewer = $4, decided_at = now()
     WHERE transaction_id = $1 AND outcome IS NULL
     RETURNING transaction_id`,
    [id, decision.outcome, decision.reasons, decision.reviewer],
  );
  return saved.length === 1;
}
