"use client";

import {
  type FormEvent,
  type ReactNode,
  startTransition,
  useActionState,
  useEffect,
  useState,
} from "react";

import { MAX_REASONS, problemWith } from "@/lib/reasons";

import { Band } from "./drawings";
import type { ActionState } from "./run";

export interface Choice {
  value: string;
  /** On the switch, as in "Grant". */
  label: string;
  /** The sentence it puts on the paper. */
  answer: string;
  /** On the button, as in "Grant and send the letter". */
  button: string;
  /** Whether the model pointed the other way. */
  againstModel: boolean;
}

/** The paper the analyst decides on. For credit it is the letter itself, and for fraud the record.
 * Everything on it but the answer and the reasons is fixed. */
export function DecisionSheet({
  id,
  explanationId,
  draft,
  choices,
  choose,
  before,
  lead,
  reasonsTitle,
  children,
  action,
}: {
  id: string | number;
  explanationId: string;
  draft: string;
  choices: Choice[];
  /** On the button until something is chosen. */
  choose: string;
  /** The paragraphs above the answer. */
  before: ReactNode;
  /** The sentence the answer follows, in the same paragraph. */
  lead?: string;
  reasonsTitle: string;
  /** The text below the reasons. */
  children: ReactNode;
  action: (state: ActionState, form: FormData) => Promise<ActionState>;
}) {
  const [state, formAction, pending] = useActionState(action, { error: null });
  // Nothing is chosen in advance: the model's answer must not become the decision by default.
  const [chosen, setChosen] = useState<Choice | null>(null);
  const [text, setText] = useState(draft);
  const problem = chosen && problemWith(text, draft, chosen.againstModel);

  // Not through the form's action attribute, which would clear the fields after an error.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const form = new FormData(event.currentTarget, submitter);
    startTransition(() => formAction(form));
  }

  return (
    <form className="sheet" onSubmit={submit} aria-label="Your decision">
      <Band />
      <h2>Your decision</h2>
      {state.error && !pending ? (
        <p role="alert" className="alert">
          {state.error} Nothing was decided, and your text is still here.
        </p>
      ) : null}
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="explanationId" value={explanationId} />
      <fieldset disabled={pending}>
        <div className="pick" role="radiogroup" aria-label="Your decision">
          {choices.map((choice) => (
            <label key={choice.value}>
              <input
                type="radio"
                name="outcome"
                value={choice.value}
                checked={chosen?.value === choice.value}
                onChange={() => setChosen(choice)}
              />
              {choice.label}
            </label>
          ))}
        </div>
        <div className="letter">
          {before}
          <p>
            {lead ? `${lead} ` : null}
            <span className={chosen ? undefined : "slot"}>
              {chosen?.answer ?? "Your answer appears here."}
            </span>
          </p>
          <label htmlFor="reason">
            {reasonsTitle} <span className="faint">you can edit these</span>
          </label>
          <textarea
            id="reason"
            name="reason"
            rows={5}
            maxLength={MAX_REASONS}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-describedby="problem"
          />
          {children}
        </div>
        <output id="problem" className="problem">
          {problem}
        </output>
        <button
          type="submit"
          className="go"
          name="intent"
          value="decide"
          disabled={!chosen || problem !== null}
        >
          {pending ? "Saving" : (chosen?.button ?? choose)}
        </button>
        <button type="submit" className="other" name="intent" value="reject">
          Reject this draft
        </button>
      </fieldset>
      {pending ? <Slow /> : null}
    </form>
  );
}

/** Appears when saving takes longer than it does with the model's service awake. */
function Slow() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 5_000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <output className="problem">
      {slow
        ? "The decision goes into the model's records first, and that service is starting. It can take three minutes. Stay on this page."
        : null}
    </output>
  );
}
