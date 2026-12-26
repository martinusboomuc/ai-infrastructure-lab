import { Aside, DecidedSheet, Stamp, WaitingAside } from "@/app/parts";
import { DecisionSheet } from "@/app/sheet";
import { StepForm } from "@/app/step-form";
import type { Application, Outcome } from "@/lib/application";
import type { CreditWork } from "@/lib/drafts";
import {
  ANSWERS,
  DEMONSTRATION,
  greeting,
  opening,
  REASONS,
  REGARDS,
  WHO_DECIDED,
} from "@/lib/letter";
import type { Attempt } from "@/lib/work";

import { estimateAction, retryLetterAction, reviewAction } from "./actions";

const STAMPS: Record<Outcome, string> = { granted: "Granted", declined: "Declined" };

/** What the analyst can do next, or the letter with what was decided. */
export function Decision({
  application,
  kept,
  attempt,
}: {
  application: Application;
  kept: CreditWork;
  attempt: Attempt | undefined;
}) {
  const { id, name, applicantId, stage } = application;
  const { estimate, draft } = kept;
  if (stage === "Decided" || stage === "Letter sent") {
    return <Decided application={application} kept={kept} />;
  }
  if (attempt?.error === null) return <WaitingAside attempt={attempt} />;
  if (stage === "New" || !estimate || !draft) {
    return (
      <Aside title={estimate ? "Ask for a draft" : "Ask the model first"}>
        {attempt ? (
          <p role="alert" className="bad">
            {attempt.error} The application is still in {stage}, and nothing was decided.
          </p>
        ) : draft ? (
          <p>The draft is ready, but the CRM still has this application in New.</p>
        ) : estimate ? (
          <p>
            The estimate is there, and has no draft yet or only a rejected one. A language model
            writes the reasons for you to correct.
          </p>
        ) : (
          <p>
            It estimates the risk and says what moved it. A language model then drafts the reasons
            for you to correct.
          </p>
        )}
        <StepForm
          id={id}
          action={estimateAction}
          label={attempt || draft ? "Try again" : estimate ? "Write a draft" : "Estimate the risk"}
          pending="Asking the model"
        />
      </Aside>
    );
  }
  const flagged = estimate.decision === "flag";
  return (
    <DecisionSheet
      key={draft.explanationId}
      id={id}
      explanationId={draft.explanationId}
      draft={draft.text}
      choose="Choose grant or decline"
      choices={[
        {
          value: "granted",
          label: "Grant",
          answer: ANSWERS.granted,
          button: "Grant and send the letter",
          againstModel: flagged,
        },
        {
          value: "declined",
          label: "Decline",
          answer: ANSWERS.declined,
          button: "Decline and send the letter",
          againstModel: !flagged,
        },
      ]}
      before={<p>{greeting(name)}</p>}
      lead={opening(applicantId)}
      reasonsTitle={REASONS}
      action={reviewAction}
    >
      <Closing />
    </DecisionSheet>
  );
}

function Decided({ application, kept }: { application: Application; kept: CreditWork }) {
  const { id, name, applicantId, stage, outcome, explanation, reviewer } = application;
  if (!outcome) {
    return (
      <Aside title="No decision in the CRM">
        <p>This application is in {stage}, but the CRM does not say what was decided.</p>
      </Aside>
    );
  }
  const sent = stage === "Letter sent";
  return (
    <DecidedSheet title="The letter">
      <div className="letter">
        <p>{greeting(name)}</p>
        <p>
          {opening(applicantId)} {ANSWERS[outcome]}
        </p>
        <p>
          {REASONS}
          <br />
          <span className="reasons">{explanation ?? "Not recorded in the CRM."}</span>
        </p>
        <Closing />
      </div>
      <Stamp word={STAMPS[outcome]} by={reviewer} at={kept.reviewedAt}>
        <br />
        {sent ? "The letter was sent" : "The letter was not sent"}
      </Stamp>
      {sent ? null : (
        <>
          <p role="alert" className="alert">
            {kept.letterError ?? "The decision is saved, and the letter is still to be sent."}
          </p>
          <StepForm id={id} action={retryLetterAction} label="Send the letter" pending="Sending" />
        </>
      )}
    </DecidedSheet>
  );
}

function Closing() {
  return (
    <>
      <p>{WHO_DECIDED}</p>
      <p>
        {REGARDS[0]}
        <br />
        {REGARDS[1]}
      </p>
      <p className="faint small">{DEMONSTRATION}</p>
    </>
  );
}
