"use server";

import { refresh } from "next/cache";

import { parseId } from "@/lib/application";
import { RefusedError, UpstreamError } from "@/lib/upstream";
import { decide, rejectDraft, retryLetter, score } from "@/lib/workflow";

export interface ActionState {
  error: string | null;
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** Everything in the form comes from the browser. The checks are in lib/workflow.ts. */
async function run(form: FormData, step: (id: number) => Promise<void>): Promise<ActionState> {
  const id = parseId(field(form, "id"));
  if (id === null) return { error: "This application does not exist." };
  try {
    await step(id);
  } catch (error) {
    if (error instanceof UpstreamError || error instanceof RefusedError) {
      return { error: error.message };
    }
    throw error;
  }
  refresh();
  return { error: null };
}

export async function scoreAction(_: ActionState, form: FormData) {
  return run(form, score);
}

export async function reviewAction(_: ActionState, form: FormData) {
  const explanationId = field(form, "explanationId");
  const reviewer = field(form, "reviewer");
  if (field(form, "intent") === "reject") {
    return run(form, (id) => rejectDraft(id, { explanationId, reviewer }));
  }
  const outcome = field(form, "outcome");
  const reason = field(form, "reason");
  return run(form, (id) => decide(id, { explanationId, reviewer, outcome, reason }));
}

export async function retryLetterAction(_: ActionState, form: FormData) {
  return run(form, retryLetter);
}
