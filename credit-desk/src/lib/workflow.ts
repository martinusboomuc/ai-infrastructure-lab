import "server-only";

import { type Application, isOutcome, type Stage } from "@/lib/application";
import { explain, predict, recordReview } from "@/lib/bankml";
import { getCase } from "@/lib/cases";
import { findModelTerm, MAX_REASON, MAX_REVIEWER, rewordDraft, writeLetter } from "@/lib/letter";
import { sendLetter } from "@/lib/mail";
import { memory } from "@/lib/memory";
import { getApplication, getContactEmail, moveTo } from "@/lib/odoo";
import { RefusedError, UpstreamError } from "@/lib/upstream";

/** Runs one step on an application at a time, so a double click cannot send two letters. */
async function exclusive(id: number, stages: Stage[], step: (a: Application) => Promise<void>) {
  if (memory.busy.has(id)) {
    throw new RefusedError("Another step on this application is still running.");
  }
  memory.busy.add(id);
  try {
    const application = await getApplication(id);
    if (!application) throw new RefusedError("This application is no longer in the pipeline.");
    if (!stages.includes(application.stage)) {
      throw new RefusedError(`This application is already in ${application.stage}.`);
    }
    await step(application);
  } finally {
    memory.busy.delete(id);
  }
}

/** Asks BankML for a decision and a draft explanation. The CRM only gets the new stage. */
export function score(id: number): Promise<void> {
  return exclusive(id, ["New", "Scored"], async (application) => {
    const creditCase = await getCase(application.applicantId);
    if (!creditCase) throw new RefusedError("The case file has no data for this applicant.");
    const prediction = await predict(creditCase);
    const explanation = await explain(prediction);
    if (application.stage !== "Scored") await moveTo(id, "Scored");
    memory.drafts.set(id, {
      explanationId: explanation.explanation_id,
      requestId: prediction.request_id,
      decision: prediction.decision,
      modelVersion: prediction.model_version,
      score: prediction.score,
      threshold: prediction.threshold,
      factors: explanation.factors,
      reason: rewordDraft(explanation.summary),
    });
  });
}

export interface Review {
  explanationId: string;
  reviewer: string;
  outcome: string;
  reason: string;
}

function draftFor(id: number, explanationId: string) {
  const draft = memory.drafts.get(id);
  // Scored again in another window, or the server restarted.
  if (!draft || draft.explanationId !== explanationId) {
    throw new RefusedError("This draft is no longer the current one. Reload the page.");
  }
  return draft;
}

function reviewerName(value: string): string {
  const reviewer = value.trim();
  if (!reviewer || reviewer.length > MAX_REVIEWER) {
    throw new RefusedError(`Enter your name, up to ${MAX_REVIEWER} characters.`);
  }
  return reviewer;
}

/** Rejects the draft explanation. Nothing is decided and no letter goes out. */
export function rejectDraft(id: number, review: Pick<Review, "explanationId" | "reviewer">) {
  return exclusive(id, ["Scored"], async () => {
    draftFor(id, review.explanationId);
    const reviewer = reviewerName(review.reviewer);
    await recordReview(review.explanationId, {
      outcome: "rejected",
      reviewer,
      note: "Rejected in the Credit desk.",
    });
    memory.drafts.delete(id);
  });
}

/** Records the analyst's decision, first in BankML and then in the CRM, and sends the letter. */
export function decide(id: number, review: Review): Promise<void> {
  return exclusive(id, ["Scored"], async (application) => {
    const draft = draftFor(id, review.explanationId);
    const reviewer = reviewerName(review.reviewer);
    const outcome = review.outcome;
    if (!isOutcome(outcome)) throw new RefusedError("Choose whether to grant or decline.");
    const reason = review.reason.replace(/\r\n/g, "\n").trim();
    if (!reason || reason.length > MAX_REASON) {
      throw new RefusedError(`Give the reasons, up to ${MAX_REASON} characters.`);
    }
    const term = findModelTerm(reason);
    if (term) {
      throw new RefusedError(
        `The reasons still use the model's word “${term}”. Rewrite them for the applicant.`,
      );
    }
    const edited = reason !== draft.reason.trim();
    const overrides = (draft.decision === "flag") === (outcome === "granted");
    if (overrides && !edited) {
      throw new RefusedError(
        "You decided differently from the model. Rewrite the reasons so they support your decision.",
      );
    }

    const note = `Credit ${outcome}. Text ${edited ? "edited" : "unchanged"} by the reviewer.`;
    const fingerprint = JSON.stringify([reviewer, note]);
    if (draft.recordedReview !== fingerprint) {
      await recordReview(draft.explanationId, { outcome: "approved", reviewer, note });
      draft.recordedReview = fingerprint;
    }
    await moveTo(id, "Decided", {
      credit_request_id: draft.requestId,
      credit_decision: draft.decision,
      credit_outcome: outcome,
      credit_model_version: draft.modelVersion,
      credit_explanation: reason,
      credit_reviewer: reviewer,
    });
    memory.drafts.delete(id);
    await deliver({ ...application, stage: "Decided", outcome, explanation: reason });
  });
}

/** Sends the letter of a decided application whose first attempt failed. */
export function retryLetter(id: number): Promise<void> {
  return exclusive(id, ["Decided"], deliver);
}

/** The decision is already saved, so a failure here is kept for the page to show and not thrown. */
async function deliver(application: Application): Promise<void> {
  const { id, outcome, explanation, contactId } = application;
  memory.letterErrors.delete(id);
  try {
    if (!memory.sent.has(id)) {
      if (!outcome || !explanation) {
        throw new RefusedError("The CRM has no decision or no reasons for this application.");
      }
      const email = contactId === null ? null : await getContactEmail(contactId);
      if (!email) throw new RefusedError("The applicant has no email address in the CRM.");
      const { name, applicantId } = application;
      await sendLetter(email, writeLetter({ name, applicantId, outcome, reason: explanation }));
      memory.sent.add(id);
    }
    try {
      await moveTo(id, "Letter sent");
    } catch {
      throw new UpstreamError(
        "The letter was sent, but the CRM could not be updated. Trying again will not send it twice.",
      );
    }
    memory.sent.delete(id);
  } catch (error) {
    if (!(error instanceof UpstreamError || error instanceof RefusedError)) throw error;
    memory.letterErrors.set(id, error.message);
  }
}
