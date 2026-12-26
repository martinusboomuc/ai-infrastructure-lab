import "server-only";

import { type Application, isOutcome, type Stage } from "@/lib/application";
import { explain, predict, recordReview } from "@/lib/bankml";
import { getCase } from "@/lib/cases";
import { creditWork, saveCreditWork } from "@/lib/drafts";
import { writeLetter } from "@/lib/letter";
import { sendLetter } from "@/lib/mail";
import { getApplication, getContactEmail, moveTo } from "@/lib/odoo";
import { problemWith, rewordDraft, tidy } from "@/lib/reasons";
import { RefusedError, UpstreamError } from "@/lib/upstream";
import { exclusive } from "@/lib/work";

export const creditKey = (id: number) => `credit:${id}`;

function onApplication(id: number, stages: Stage[], step: (a: Application) => Promise<void>) {
  return exclusive(creditKey(id), async () => {
    const application = await getApplication(id);
    if (!application) throw new RefusedError("This application is no longer in the pipeline.");
    if (!stages.includes(application.stage)) {
      throw new RefusedError(`This application is already in ${application.stage}.`);
    }
    await step(application);
  });
}

/** Asks BankML for an estimate and for the reasons in words. The CRM only gets the new stage. What
 * is already there is not asked for again: the estimate stays after a rejected draft, and both stay
 * when only the CRM failed. */
export function estimate(id: number): Promise<void> {
  return onApplication(id, ["New", "Scored"], async (application) => {
    let { estimate: found, draft } = await creditWork(id);
    if (!found) {
      const creditCase = await getCase(application.applicantId);
      if (!creditCase) throw new RefusedError("The case file has no data for this applicant.");
      found = await predict(creditCase);
      await saveCreditWork(id, { estimate: found });
    }
    if (!draft) {
      const { explanation_id: explanationId, summary } = await explain("credit", found);
      draft = { explanationId, text: rewordDraft("credit", summary) };
      await saveCreditWork(id, { draft, recordedReview: null, reviewedAt: null });
    }
    if (application.stage !== "Scored") await moveTo(id, "Scored");
  });
}

export interface Review {
  explanationId: string;
  /** The name in the analyst's sign-in. */
  reviewer: string;
  outcome: string;
  reason: string;
}

async function currentDraft(id: number, explanationId: string) {
  const { estimate: found, draft, recordedReview } = await creditWork(id);
  // Drafted again in another window.
  if (!found || draft?.explanationId !== explanationId) {
    throw new RefusedError("This draft is no longer the current one. Reload the page.");
  }
  return { found, draft, recordedReview };
}

/** Rejects the draft. Nothing is decided and no letter goes out. */
export function rejectDraft(id: number, review: Pick<Review, "explanationId" | "reviewer">) {
  return onApplication(id, ["Scored"], async () => {
    await currentDraft(id, review.explanationId);
    await recordReview("credit", review.explanationId, {
      outcome: "rejected",
      reviewer: review.reviewer,
      note: "Rejected in the desk.",
    });
    await saveCreditWork(id, { draft: null });
  });
}

/** Records the analyst's decision, first in BankML and then in the CRM, and sends the letter. An
 * error thrown here means that the CRM has no decision. */
export function decide(id: number, review: Review): Promise<void> {
  return onApplication(id, ["Scored"], async (application) => {
    const { found, draft, recordedReview } = await currentDraft(id, review.explanationId);
    const { reviewer, outcome } = review;
    if (!isOutcome(outcome)) throw new RefusedError("Choose whether to grant or decline.");
    const reason = tidy(review.reason);
    const againstModel = (found.decision === "flag") === (outcome === "granted");
    const problem = problemWith(reason, draft.text, againstModel);
    if (problem) throw new RefusedError(problem);

    const edited = reason !== tidy(draft.text);
    const note = `Credit ${outcome}. Text ${edited ? "edited" : "unchanged"} by the reviewer.`;
    const fingerprint = JSON.stringify([reviewer, note]);
    if (recordedReview !== fingerprint) {
      await recordReview("credit", draft.explanationId, { outcome: "approved", reviewer, note });
      await saveCreditWork(id, { recordedReview: fingerprint, reviewedAt: new Date() });
    }
    await moveTo(id, "Decided", {
      credit_request_id: found.requestId,
      credit_decision: found.decision,
      credit_outcome: outcome,
      credit_model_version: found.modelVersion,
      credit_explanation: reason,
      credit_reviewer: reviewer,
    });
    await deliver({ ...application, stage: "Decided", outcome, explanation: reason });
  });
}

/** Sends the letter of a decided application whose first attempt failed. */
export function retryLetter(id: number): Promise<void> {
  return onApplication(id, ["Decided"], deliver);
}

/** The decision is already saved, so a failure here is kept for the page to show and not thrown. */
async function deliver(application: Application): Promise<void> {
  const { id } = application;
  try {
    const { letterSentAt } = await creditWork(id);
    if (!letterSentAt) await send(application);
    try {
      await moveTo(id, "Letter sent");
    } catch {
      throw new UpstreamError(
        "The letter was sent, but the CRM could not be updated. Trying again will not send it twice.",
      );
    }
    await saveCreditWork(id, { letterError: null });
  } catch (error) {
    if (!(error instanceof UpstreamError || error instanceof RefusedError)) throw error;
    // When the database is what failed, the page says so itself.
    await saveCreditWork(id, { letterError: error.message }).catch(() => {});
  }
}

/** The letter counts as sent before it goes. A crash at the wrong moment can then lose a letter,
 * and never send two. */
async function send({ id, name, applicantId, outcome, explanation, contactId }: Application) {
  if (!outcome || !explanation) {
    throw new RefusedError("The CRM has no decision or no reasons for this application.");
  }
  const email = contactId === null ? null : await getContactEmail(contactId);
  if (!email) throw new RefusedError("The applicant has no email address in the CRM.");
  await saveCreditWork(id, { letterSentAt: new Date(), letterError: null });
  try {
    await sendLetter(email, writeLetter({ name, applicantId, outcome, reason: explanation }));
  } catch (error) {
    await saveCreditWork(id, { letterSentAt: null });
    throw error;
  }
}
