"use server";

import { refresh } from "next/cache";

import { parseId } from "@/lib/application";
import { type Person, signedIn, SignInError } from "@/lib/auth";
import { RefusedError, UpstreamError } from "@/lib/upstream";
import { decide, rejectDraft, retryLetter, score } from "@/lib/workflow";

export interface ActionState {
  error: string | null;
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

/** Everything in the form comes from the browser. The checks are in lib/workflow.ts. Who decides
 * comes from the sign-in, never from the form. */
async function run(
  form: FormData,
  step: (id: number, person: Person) => Promise<void>,
): Promise<ActionState> {
  const id = parseId(field(form, "id"));
  if (id === null) return { error: "This application does not exist." };
  try {
    await step(id, await signedIn());
  } catch (error) {
    if (
      error instanceof UpstreamError ||
      error instanceof RefusedError ||
      error instanceof SignInError
    ) {
      return { error: error.message };
    }
    throw error;
  }
  refresh();
  return { error: null };
}

export async function scoreAction(_: ActionState, form: FormData) {
  return run(form, (id) => score(id));
}

export async function reviewAction(_: ActionState, form: FormData) {
  const explanationId = field(form, "explanationId");
  if (field(form, "intent") === "reject") {
    return run(form, (id, { name }) => rejectDraft(id, { explanationId, reviewer: name }));
  }
  const outcome = field(form, "outcome");
  const reason = field(form, "reason");
  return run(form, (id, { name }) =>
    decide(id, { explanationId, reviewer: name, outcome, reason }),
  );
}

export async function retryLetterAction(_: ActionState, form: FormData) {
  return run(form, (id) => retryLetter(id));
}
