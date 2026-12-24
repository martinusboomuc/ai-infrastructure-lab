import { useEffect, useState } from "react";
import {
  fetchRun,
  fetchRuns,
  reviewRun,
  type CopilotRun,
  type RunsResponse,
  type RunSummary,
} from "./api";
import { usePolling } from "./usePolling";

const RUNS_POLL_MS = 15_000;
const RUNNING_POLL_MS = 2_000;
// The backend's own limit (ailayer.copilot.MAX_MESSAGE_CHARS), shown so an edit can stay under it.
const MAX_MESSAGE_CHARS = 1800;

const STATUS_TEXT: Record<CopilotRun["status"], string> = {
  running: "Running",
  draft: "Draft",
  rejected: "Rejected by the checks",
  incomplete: "Incomplete",
  failed: "Failed",
};

function reviewText(run: RunSummary): string {
  if (run.review === "reject") return "Rejected";
  if (run.review === "approve") return run.sent ? "Sent" : "Approved, not sent";
  return STATUS_TEXT[run.status];
}

function fileName(url: string): string {
  return url.split("/").pop() ?? url;
}

function RunDetail({
  id,
  discord,
  administrator,
}: {
  id: string;
  discord: boolean;
  administrator: boolean;
}) {
  const [run, setRun] = useState<CopilotRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const result = await fetchRun(id);
        if (cancelled) return;
        setRun(result);
        setMessage(result.review?.message ?? result.draft?.discord_message ?? "");
        setError(null);
        if (result.status === "running") timer = setTimeout(load, RUNNING_POLL_MS);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    }
    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id]);

  async function decide(decision: "approve" | "reject") {
    if (!run?.draft) return;
    setBusy(true);
    try {
      const edited = message === run.draft.discord_message ? null : message;
      setRun(await reviewRun(run.id, decision, decision === "approve" ? edited : null));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!run) {
    return error ? (
      <p className="graph-error">{error}</p>
    ) : (
      <p className="alerts-empty">Loading…</p>
    );
  }
  if (run.status === "running") {
    return (
      <p className="alerts-empty">
        Gathering evidence for {run.alert.name} on {run.alert.target}. A run takes up to two
        minutes.
      </p>
    );
  }

  const draft = run.draft;
  const calls = new Map((run.tool_calls ?? []).map((call) => [call.label, call]));
  const reviewable = administrator && run.status === "draft" && !run.review;

  return (
    <div className="copilot-run">
      <div className="alert-header">
        <span className="alert-name">
          {run.alert.name} · {run.alert.target}
        </span>
        <span className={`copilot-status ${run.status}`}>{STATUS_TEXT[run.status]}</span>
      </div>
      {run.reason && <p className="graph-error">{run.reason}</p>}

      {draft && (
        <>
          <section className="copilot-section">
            <h3>Diagnosis</h3>
            <p>{draft.diagnosis}</p>
            <p className="copilot-cause">Likely cause: {draft.likely_cause}</p>
          </section>

          <section className="copilot-section">
            <h3>Evidence</h3>
            <ul>
              {draft.evidence.map((item, i) => (
                <li key={i}>
                  <span className="copilot-call">
                    {item.call} {calls.get(item.call)?.name}
                  </span>{" "}
                  {item.fact}
                </li>
              ))}
            </ul>
          </section>

          <section className="copilot-section">
            <h3>Runbook</h3>
            {draft.runbook ? (
              <a href={draft.runbook} target="_blank" rel="noreferrer" className="detail-link">
                {fileName(draft.runbook)} &rarr;
              </a>
            ) : (
              <p className="alerts-empty">None found for this alert.</p>
            )}
            {draft.next_steps.length > 0 && (
              <ol>
                {draft.next_steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            )}
          </section>

          <section className="copilot-section">
            <h3>Discord message for #homelab-alerts</h3>
            <textarea
              className="copilot-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              readOnly={!reviewable}
              rows={6}
              aria-label="Discord message"
            />
            <div className="copilot-actions">
              <span className="bench-note">
                {message.length} / {MAX_MESSAGE_CHARS}
                {!administrator && !run.review && " · only an administrator can send it"}
                {!discord && " · no webhook configured: an approval is recorded, nothing is sent"}
              </span>
              {reviewable && (
                <>
                  <button
                    className="copilot-reject"
                    disabled={busy}
                    onClick={() => decide("reject")}
                  >
                    Reject
                  </button>
                  <button className="bench-send" disabled={busy} onClick={() => decide("approve")}>
                    Approve and send
                  </button>
                </>
              )}
            </div>
            {run.review && (
              <p className="bench-note">
                {run.review.decision === "approve" ? "Approved" : "Rejected"}
                {run.review.edited && " after editing"}
                {run.review.reviewed_by && ` by ${run.review.reviewed_by}`} at {run.review.reviewed_at}:{" "}
                {run.review.outcome}.
              </p>
            )}
          </section>
        </>
      )}

      {error && <p className="graph-error">{error}</p>}

      <p className="bench-note">
        {(run.tool_calls ?? []).map((call) => `${call.label} ${call.name}`).join(", ") ||
          "No tool calls"}
        {" · "}
        {run.model_calls?.length ?? 0} model calls
        {run.tokens && ` · ${run.tokens.prompt + run.tokens.completion} tokens`}
        {run.duration_ms !== undefined && ` · ${(run.duration_ms / 1000).toFixed(1)} s`}
        {run.stored === false && " · not stored in Azure"}
      </p>
    </div>
  );
}

// The copilot's runs, newest first, and the selected one. `selected` comes from the alerts list,
// which starts a run and passes its id here.
export function CopilotPanel({
  selected,
  onSelect,
  administrator,
}: {
  selected: string | null;
  onSelect: (id: string) => void;
  administrator: boolean;
}) {
  const { data, error } = usePolling<RunsResponse>(fetchRuns, RUNS_POLL_MS);

  return (
    <section className="copilot">
      <h2 className="detail-links-heading">Incident copilot</h2>
      <p className="bench-note">
        Drafts a diagnosis of a firing alert from the lab's tools and runbooks. Nothing is sent to
        Discord unless an administrator approves it.
      </p>
      {error && !data && <p className="graph-error">{error}</p>}
      {data?.error && (
        <p className="graph-error">Past runs could not be read from Azure ({data.error}).</p>
      )}
      {data && data.runs.length === 0 && <p className="alerts-empty">No runs yet.</p>}
      {data && data.runs.length > 0 && (
        <div className="copilot-runs">
          {data.runs.map((run) => (
            <button
              key={run.id}
              className={`copilot-run-row ${run.id === selected ? "active" : ""}`}
              onClick={() => onSelect(run.id)}
            >
              <span>{run.alert}</span>
              <span className="alert-meta">{run.target}</span>
              <span className="alert-since">{reviewText(run)}</span>
            </button>
          ))}
        </div>
      )}
      {selected && (
        <RunDetail
          key={selected}
          id={selected}
          discord={data?.discord ?? false}
          administrator={administrator}
        />
      )}
    </section>
  );
}
