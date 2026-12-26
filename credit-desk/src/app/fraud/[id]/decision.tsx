import { formatAmount, formatChance, formatPaidAt } from "@/app/format";
import { Aside, DecidedSheet, Stamp, WaitingAside } from "@/app/parts";
import { DecisionSheet } from "@/app/sheet";
import { StepForm } from "@/app/step-form";
import type { Payment, PaymentOutcome } from "@/lib/payments";
import type { Attempt } from "@/lib/work";

import { draftAction, reviewAction } from "./actions";

const ANSWERS: Record<PaymentOutcome, string> = {
  released: "Released. The payment may go through.",
  blocked: "Blocked. The payment does not go through.",
};
const STAMPS: Record<PaymentOutcome, string> = { released: "Released", blocked: "Blocked" };
const REASONS = "The reasons:";

/** What the analyst can do next, or the record of what was decided. */
export function Decision({ payment, attempt }: { payment: Payment; attempt: Attempt | undefined }) {
  const { id, draft, outcome } = payment;
  if (outcome) {
    return (
      <DecidedSheet title="The record">
        <div className="letter">
          <p>{subject(payment)}</p>
          <p>{ANSWERS[outcome]}</p>
          <p>
            {REASONS}
            <br />
            <span className="reasons">{payment.reasons}</span>
          </p>
          <p>{whoDecided(payment)}</p>
        </div>
        <Stamp word={STAMPS[outcome]} by={payment.reviewer} at={payment.decidedAt} />
      </DecidedSheet>
    );
  }
  if (attempt?.error === null) return <WaitingAside attempt={attempt} />;
  if (!draft) {
    return (
      <Aside title="Ask for the reasons first">
        {attempt ? (
          <p role="alert" className="bad">
            {attempt.error} The payment is still waiting, and nothing was decided.
          </p>
        ) : (
          <p>
            A language model turns what moved the estimate into a first text. You correct it, and
            you decide.
          </p>
        )}
        <StepForm
          id={id}
          action={draftAction}
          label={attempt ? "Try again" : "Write a draft"}
          pending="Asking the model"
        />
      </Aside>
    );
  }
  return (
    <DecisionSheet
      key={draft.explanationId}
      id={id}
      explanationId={draft.explanationId}
      draft={draft.text}
      choose="Choose release or block"
      choices={[
        {
          value: "released",
          label: "Release",
          answer: ANSWERS.released,
          button: "Release this payment",
          againstModel: true,
        },
        {
          value: "blocked",
          label: "Block",
          answer: ANSWERS.blocked,
          button: "Block this payment",
          againstModel: false,
        },
      ]}
      before={<p>{subject(payment)}</p>}
      reasonsTitle={REASONS}
      action={reviewAction}
    >
      <p>{whoDecided(payment)}</p>
    </DecisionSheet>
  );
}

function subject({ request: { transaction }, cardEnding }: Payment): string {
  const paidAt = formatPaidAt(transaction.trans_date_trans_time);
  return `Payment of ${formatAmount(transaction.amt)} with the card ending ${cardEnding}, on ${paidAt}.`;
}

function whoDecided({ estimate: { modelVersion, score } }: Payment): string {
  return `Version ${modelVersion} of the model stopped this payment and put the chance of fraud at ${formatChance(score)}. A fraud analyst made the decision.`;
}
