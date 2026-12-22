"use client";

import { useActionState } from "react";

import { retryLetterAction, scoreAction } from "./actions";

const STEPS = {
  score: {
    action: scoreAction,
    pending: "Scoring. The first one can take a minute while BankML starts.",
  },
  letter: { action: retryLetterAction, pending: "Sending the letter." },
};

/** One button that runs one step on the application. */
export function StepForm({ id, step, label }: { id: number; step: keyof typeof STEPS; label: string }) {
  const { action, pending: pendingText } = STEPS[step];
  const [state, formAction, pending] = useActionState(action, { error: null });
  return (
    <form action={formAction}>
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending}>
        {label}
      </button>
      <output className="status">
        {pending ? pendingText : ""}
      </output>
      {state.error && !pending ? (
        <p role="alert" className="notice">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
