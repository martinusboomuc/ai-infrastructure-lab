"use server";

import { type ActionState, field, run } from "@/app/run";
import { parseId } from "@/lib/application";
import { RefusedError } from "@/lib/upstream";
import { inBackground } from "@/lib/work";
import { creditKey, decide, estimate, rejectDraft, retryLetter } from "@/lib/workflow";

function idIn(form: FormData): number {
  const id = parseId(field(form, "id"));
  if (id === null) throw new RefusedError("This application does not exist.");
  return id;
}

export async function estimateAction(_: ActionState, form: FormData) {
  return run("credit", () => {
    const id = idIn(form);
    inBackground(creditKey(id), () => estimate(id));
  });
}

export async function reviewAction(_: ActionState, form: FormData) {
  const explanationId = field(form, "explanationId");
  return run("credit", ({ name: reviewer }) => {
    const id = idIn(form);
    if (field(form, "intent") === "reject") return rejectDraft(id, { explanationId, reviewer });
    const outcome = field(form, "outcome");
    return decide(id, { explanationId, reviewer, outcome, reason: field(form, "reason") });
  });
}

export async function retryLetterAction(_: ActionState, form: FormData) {
  return run("credit", () => retryLetter(idIn(form)));
}
