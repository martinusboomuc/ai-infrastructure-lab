import "server-only";

import { explain, recordReview } from "@/lib/bankml";
import {
  getPayment,
  isPaymentOutcome,
  type Payment,
  saveDecision,
  saveDraft,
  saveReview,
} from "@/lib/payments";
import { problemWith, rewordDraft, tidy } from "@/lib/reasons";
import { RefusedError } from "@/lib/upstream";
import { exclusive } from "@/lib/work";
import type { Review } from "@/lib/workflow";

export const fraudKey = (id: string) => `fraud:${id}`;

function onPayment(id: string, step: (payment: Payment) => Promise<void>) {
  return exclusive(fraudKey(id), async () => {
    const payment = await getPayment(id);
    if (!payment) throw new RefusedError("This payment is not in the queue.");
    if (payment.outcome) throw new RefusedError(`This payment is already ${payment.outcome}.`);
    await step(payment);
  });
}

/** Asks for the reasons in words. The estimate came with the payment. */
export function draftReasons(id: string): Promise<void> {
  return onPayment(id, async ({ estimate }) => {
    const explanation = await explain("fraud", estimate);
    await saveDraft(id, {
      explanationId: explanation.explanation_id,
      text: rewordDraft("fraud", explanation.summary),
    });
  });
}

function currentDraft({ draft }: Payment, explanationId: string) {
  if (draft?.explanationId !== explanationId) {
    throw new RefusedError("This draft is no longer the current one. Reload the page.");
  }
  return draft;
}

/** Rejects the draft. The payment stays where it was. */
export function rejectPaymentDraft(
  id: string,
  review: Pick<Review, "explanationId" | "reviewer">,
): Promise<void> {
  return onPayment(id, async (payment) => {
    currentDraft(payment, review.explanationId);
    await recordReview("fraud", review.explanationId, {
      outcome: "rejected",
      reviewer: review.reviewer,
      note: "Rejected in the desk.",
    });
    await saveDraft(id, null);
  });
}

/** Records the analyst's decision, first in BankML and then in the desk's database. */
export function decidePayment(id: string, review: Review): Promise<void> {
  return onPayment(id, async (payment) => {
    const draft = currentDraft(payment, review.explanationId);
    const { reviewer, outcome } = review;
    if (!isPaymentOutcome(outcome)) throw new RefusedError("Choose whether to release or block.");
    const reasons = tidy(review.reason);
    // The model stopped the payment, so releasing it is always against the model.
    const problem = problemWith(reasons, draft.text, outcome === "released");
    if (problem) throw new RefusedError(problem);

    const edited = reasons !== tidy(draft.text);
    const note = `Payment ${outcome}. Text ${edited ? "edited" : "unchanged"} by the reviewer.`;
    const fingerprint = JSON.stringify([reviewer, note]);
    if (payment.recordedReview !== fingerprint) {
      await recordReview("fraud", draft.explanationId, { outcome: "approved", reviewer, note });
      await saveReview(id, fingerprint);
    }
    if (!(await saveDecision(id, { outcome, reasons, reviewer }))) {
      throw new RefusedError("Somebody else has just decided this payment. Reload the page.");
    }
  });
}
