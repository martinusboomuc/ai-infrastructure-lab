"use client";

import { type FormEvent, startTransition, useActionState, useState } from "react";

import type { Outcome } from "@/lib/application";
import { MAX_REASON, MAX_REVIEWER, writeLetter } from "@/lib/letter";

import { reviewAction } from "./actions";

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: "granted", label: "Grant the credit" },
  { value: "declined", label: "Decline the credit" },
];

interface Props {
  id: number;
  name: string;
  applicantId: string;
  explanationId: string;
  draftReason: string;
}

export function ReviewForm({ id, name, applicantId, explanationId, draftReason }: Props) {
  const [state, formAction, pending] = useActionState(reviewAction, { error: null });
  // Nothing is chosen in advance: the model's answer must not become the decision by default.
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reason, setReason] = useState(draftReason);

  // Not through the form's action attribute, which would clear the fields after an error.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const form = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(form));
  }

  return (
    <form onSubmit={submit} className="review">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="explanationId" value={explanationId} />
      <fieldset disabled={pending}>
        <legend>Your decision</legend>
        <div className="choices">
          {OUTCOMES.map(({ value, label }) => (
            <label key={value}>
              <input
                type="radio"
                name="outcome"
                value={value}
                required
                checked={outcome === value}
                onChange={() => setOutcome(value)}
              />
              {label}
            </label>
          ))}
        </div>

        <label htmlFor="reason">Reasons for the applicant</label>
        <p id="reason-help" className="help">
          Starts from the model&apos;s draft. Check it, and write it so the applicant understands it.
        </p>
        <textarea
          id="reason"
          name="reason"
          aria-describedby="reason-help"
          rows={6}
          maxLength={MAX_REASON}
          required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />

        <label htmlFor="reviewer">Your name</label>
        <input
          id="reviewer"
          name="reviewer"
          type="text"
          autoComplete="name"
          maxLength={MAX_REVIEWER}
          required
        />

        {outcome ? (
          <section className="letter" aria-label="Letter preview">
            <h3>Letter</h3>
            <pre>{writeLetter({ name, applicantId, outcome, reason }).text}</pre>
          </section>
        ) : null}

        <div className="buttons">
          <button type="submit" name="intent" value="decide">
            Save decision and send letter
          </button>
          <RejectButton />
        </div>
      </fieldset>
      <output className="status">
        {pending ? "Saving." : ""}
      </output>
      {state.error && !pending ? (
        <p role="alert" className="notice">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

/** Needs a name but no decision, so the browser's required checks are skipped and the server's
 * apply. */
function RejectButton() {
  return (
    <button type="submit" name="intent" value="reject" formNoValidate className="secondary">
      Reject this draft
    </button>
  );
}
