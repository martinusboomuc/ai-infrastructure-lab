import { useEffect, useState } from "react";
import { ENDINGS, MAX_MESSAGE_CHARS, stateOfRun, summaryOf, TOOLS } from "../alerts";
import { type CopilotRun, fetchRun, reviewRun, type ToolCallRecord } from "../api";
import { number } from "../bank/words";
import { nowInSeconds, when } from "../inside";

const RUNNING_POLL_MS = 2_000;

const at = (iso: string) => when(Date.parse(iso) / 1000, nowInSeconds());

function Read({ calls }: { calls: ToolCallRecord[] }) {
  return (
    <>
      <h4>What it read</h4>
      {calls.length === 0 && <p>Nothing.</p>}
      <ul className="read">
        {calls.map(({ label, name, arguments: asked, error }) => (
          <li key={label}>
            <span>
              {TOOLS[name] ?? name}
              {typeof asked.question === "string" && <span>&ldquo;{asked.question}&rdquo;</span>}
            </span>
            {error ? (
              <details>
                <summary className="bad">No answer</summary>
                <p>{error}</p>
              </details>
            ) : (
              <span>Read</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

function Outcome({ run }: { run: CopilotRun }) {
  const { review, tokens, duration_ms, store_error } = run;
  return (
    <>
      <h4>What a person decided</h4>
      {review ? (
        <p role="status">
          {review.decision === "approve" ? "Approved" : "Rejected"}
          {review.reviewed_by && ` by ${review.reviewed_by}`}
          {review.edited && " after a change to the message"}, {at(review.reviewed_at)}.{" "}
          {review.decision === "reject"
            ? "Nothing was sent."
            : review.sent
              ? "Sent to Discord."
              : `Not sent: ${review.outcome}.`}
        </p>
      ) : (
        <p>{run.status === "draft" ? "Nobody has decided yet." : "There was nothing to decide."}</p>
      )}
      <h4>What it took</h4>
      <p>
        {duration_ms !== undefined && `${Math.round(duration_ms / 1000)} seconds`}
        {tokens && ` and ${number(tokens.prompt + tokens.completion)} tokens`}.
        {run.started_by && ` Asked for by ${run.started_by}.`}
        {store_error && ` Azure did not take the record: ${store_error}.`}
      </p>
    </>
  );
}

function Message({
  run,
  discord,
  administrator,
  onReviewed,
}: {
  run: CopilotRun;
  discord: boolean;
  administrator: boolean;
  onReviewed: (run: CopilotRun) => void;
}) {
  const drafted = run.draft?.discord_message ?? "";
  const [message, setMessage] = useState(drafted);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  async function decide(decision: "approve" | "reject") {
    setBusy(true);
    setRefusal(null);
    try {
      const edited = decision === "approve" && message !== drafted ? message : null;
      onReviewed(await reviewRun(run.id, decision, edited));
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  if (run.review || !administrator) {
    return (
      <>
        <h4>{run.review?.sent ? "The message it sent" : "The message it wrote"}</h4>
        <blockquote>{run.review?.message ?? drafted}</blockquote>
        {!run.review && <p>Only an administrator can send it.</p>}
      </>
    );
  }
  return (
    <>
      <h4>
        <label htmlFor="message">The message for Discord</label>
      </h4>
      <textarea
        id="message"
        value={message}
        rows={7}
        maxLength={MAX_MESSAGE_CHARS}
        disabled={busy}
        onChange={(event) => setMessage(event.target.value)}
      />
      <p className="count">
        {number(message.length)} of {number(MAX_MESSAGE_CHARS)} characters. The alert itself is already
        on Discord. This adds the diagnosis to #homelab-alerts, with any change you make here.
        {!discord && " Discord is not connected: an approval is recorded and nothing is sent."}
      </p>
      <div className="doors">
        <button disabled={busy || message.trim() === ""} onClick={() => decide("approve")}>
          {discord ? "Approve and send" : "Approve"}
        </button>
        <button disabled={busy} onClick={() => decide("reject")}>
          Reject
        </button>
      </div>
      {refusal && (
        <p className="missing bad" role="alert">
          Not done: {refusal}.
        </p>
      )}
    </>
  );
}

// One run of the incident copilot: what it thinks happened, from what, and what became of it.
export function Diagnosis({
  id,
  run: given,
  onRun,
  discord,
  administrator,
}: {
  id: string;
  // The last run read, kept by the page so its list agrees with it.
  run: CopilotRun | null;
  onRun: (run: CopilotRun) => void;
  discord: boolean;
  administrator: boolean;
}) {
  const run = given?.id === id ? given : null;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let left = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const found = await fetchRun(id);
        if (left) return;
        onRun(found);
        setError(null);
        if (found.status === "running") timer = setTimeout(load, RUNNING_POLL_MS);
      } catch (failure) {
        if (left) return;
        setError(failure instanceof Error ? failure.message : String(failure));
        timer = setTimeout(load, RUNNING_POLL_MS * 5);
      }
    }
    void load();
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [id, onRun]);

  if (!run) {
    return <p className="missing">{error ? `It could not be read: ${error}.` : "Reading the diagnosis."}</p>;
  }
  const { alert, draft, status } = run;
  const calls = run.tool_calls ?? [];
  const nameOf = (label: string) => TOOLS[calls.find((call) => call.label === label)?.name ?? ""];
  const heading = (
    <>
      <h3>
        {alert.name}, {alert.target}
      </h3>
      <p className="facts-line">
        <span>{at(run.started_at)}</span>
        <span>{stateOfRun(summaryOf(run))}</span>
      </p>
    </>
  );
  if (status === "running") {
    return (
      <div className="diagnosis writing" role="status">
        <div>
          {heading}
          <p className="lead">Reading the lab. It takes up to two minutes, and appears here by itself.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="diagnosis">
      <div>
        {heading}
        {draft ? (
          <>
            <p className="lead">{draft.likely_cause}</p>
            <p>{draft.diagnosis}</p>
            {draft.evidence.length > 0 && (
              <>
                <h4>What it based this on</h4>
                <ul className="evidence">
                  {draft.evidence.map(({ call, fact }) => (
                    <li key={`${call}-${fact}`}>
                      {fact}
                      <span>{nameOf(call) ?? call}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {draft.next_steps.length > 0 && (
              <>
                <h4>What to check</h4>
                <ol>
                  {draft.next_steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </>
            )}
            {draft.runbook && (
              <p className="runbook">
                <a href={draft.runbook} target="_blank" rel="noopener">
                  Runbook for this alert
                </a>
              </p>
            )}
            <Message run={run} discord={discord} administrator={administrator} onReviewed={onRun} />
          </>
        ) : (
          <>
            <p className="lead">There is no draft to read.</p>
            <p>{ENDINGS[status]}</p>
          </>
        )}
        {status !== "draft" && run.reason && <p className="missing">Reason: {run.reason}.</p>}
      </div>
      <aside aria-label="About this diagnosis">
        <Read calls={calls} />
        <Outcome run={run} />
      </aside>
    </div>
  );
}
