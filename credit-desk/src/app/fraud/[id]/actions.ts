"use server";

import { type ActionState, field, run } from "@/app/run";
import { decidePayment, draftReasons, fraudKey, rejectPaymentDraft } from "@/lib/fraud";
import { inBackground } from "@/lib/work";

export async function draftAction(_: ActionState, form: FormData) {
  return run("fraud", () => {
    const id = field(form, "id");
    inBackground(fraudKey(id), () => draftReasons(id));
  });
}

export async function reviewAction(_: ActionState, form: FormData) {
  const id = field(form, "id");
  const explanationId = field(form, "explanationId");
  return run("fraud", ({ name: reviewer }) => {
    if (field(form, "intent") === "reject") {
      return rejectPaymentDraft(id, { explanationId, reviewer });
    }
    const outcome = field(form, "outcome");
    return decidePayment(id, { explanationId, reviewer, outcome, reason: field(form, "reason") });
  });
}
