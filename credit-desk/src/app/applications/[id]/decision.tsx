import type { Application, ModelDecision, Outcome } from "@/lib/application";
import type { Person } from "@/lib/auth";
import { type Draft, memory } from "@/lib/memory";

import { ReviewForm } from "./review-form";
import { StepForm } from "./step-form";

const MODEL_SAYS: Record<ModelDecision, string> = {
  flag: "Look closer: likely to default",
  pass: "No concern: default risk below the threshold",
};
const OUTCOMES: Record<Outcome, string> = { granted: "Credit granted", declined: "Credit declined" };

const percent = new Intl.NumberFormat("en-GB", { style: "percent", maximumFractionDigits: 0 });

/** What the analyst can do next, or what was decided. */
export function Decision({ application, person }: { application: Application; person: Person }) {
  const { id, stage } = application;
  if (stage === "New") {
    return (
      <section className="decision">
        <h2>Decision</h2>
        <p>Not scored yet. The model gives its view and a draft explanation. You decide.</p>
        <StepForm id={id} step="score" label="Score application" />
      </section>
    );
  }
  if (stage === "Scored") {
    const draft = memory.drafts.get(id);
    if (!draft) {
      return (
        <section className="decision">
          <h2>Decision</h2>
          <p>There is no draft to review: it was rejected, or the server restarted.</p>
          <StepForm id={id} step="score" label="Score again" />
        </section>
      );
    }
    return (
      <section className="decision">
        <ModelView draft={draft} />
        <ReviewForm
          key={draft.explanationId}
          id={id}
          name={application.name}
          applicantId={application.applicantId}
          explanationId={draft.explanationId}
          draftReason={draft.reason}
          reviewer={person.name}
        />
      </section>
    );
  }
  const letterError = memory.letterErrors.get(id);
  return (
    <section className="decision">
      <h2>{application.outcome ? OUTCOMES[application.outcome] : "No decision in the CRM"}</h2>
      <p className="subtitle">
        By {application.reviewer ?? "an unknown reviewer"}. Model version{" "}
        {application.modelVersion ?? "unknown"} said:{" "}
        {application.decision ? MODEL_SAYS[application.decision] : "nothing recorded"}.
      </p>
      {application.explanation ? <p className="reason">{application.explanation}</p> : null}
      {stage === "Decided" ? (
        <>
          <p role="alert" className="notice">
            {letterError ?? "The letter has not been sent."}
          </p>
          <StepForm id={id} step="letter" label="Send the letter" />
        </>
      ) : null}
    </section>
  );
}

function ModelView({ draft }: { draft: Draft }) {
  return (
    <div className="model">
      <h2>What the model says</h2>
      <p className="verdict">{MODEL_SAYS[draft.decision]}</p>
      <p className="subtitle">
        Estimated risk <span className="number">{percent.format(draft.score)}</span>, threshold{" "}
        <span className="number">{percent.format(draft.threshold)}</span>. Model version{" "}
        {draft.modelVersion}.
      </p>
      <ul>
        {draft.factors.map((factor) => (
          <li key={factor.feature}>
            <span className="direction">
              {factor.direction === "towards_flag" ? "Raises the risk" : "Lowers the risk"}
            </span>
            {factor.explanation}
          </li>
        ))}
      </ul>
    </div>
  );
}
