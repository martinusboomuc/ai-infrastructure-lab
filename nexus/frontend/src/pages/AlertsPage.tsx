import { useState } from "react";
import {
  type Alert,
  type AlertsResponse,
  type CopilotRun,
  fetchAlerts,
  fetchMe,
  fetchRuns,
  type RunsResponse,
  type RunSummary,
  startRun,
} from "../api";
import { severityName, stateOfRun, withRun } from "../alerts";
import { nowInSeconds, since, when } from "../inside";
import { ServiceModel } from "../stage/Stage";
import { usePolling } from "../usePolling";
import { Diagnosis } from "./Diagnosis";
import "./alerts.css";

const POLL_MS = 30_000;
const RUNS_POLL_MS = 15_000;
const ME_POLL_MS = 300_000;

const seconds = (iso: string) => Date.parse(iso) / 1000;

function Firing({
  alert,
  busy,
  onDiagnose,
}: {
  alert: Alert;
  busy: boolean;
  onDiagnose: (() => void) | null;
}) {
  const now = nowInSeconds();
  return (
    <li>
      <h3>{alert.name}</h3>
      <p className="facts-line">
        {alert.severity && (
          <span className={alert.severity === "critical" ? "bad" : ""}>
            {severityName(alert.severity)}
          </span>
        )}
        {alert.target && <span>{alert.target}</span>}
        <span>For {since(seconds(alert.starts_at), now)}</span>
        {alert.silenced && <span>Silenced</span>}
      </p>
      {/* Written for Discord, where backticks mark code. */}
      {alert.summary && <p>{alert.summary.replaceAll("`", "")}</p>}
      {(onDiagnose || alert.runbook_url) && (
        <div className="doors">
          {onDiagnose && (
            <button disabled={busy} onClick={onDiagnose}>
              {busy ? "Writing a diagnosis" : "Ask for a diagnosis"}
            </button>
          )}
          {alert.runbook_url && (
            <a href={alert.runbook_url} target="_blank" rel="noopener">
              Runbook
            </a>
          )}
        </div>
      )}
    </li>
  );
}

function Now({
  data,
  error,
  administrator,
  busy,
  refusal,
  onDiagnose,
}: {
  data: AlertsResponse | null;
  error: string | null;
  administrator: boolean;
  // The copilot writes one diagnosis at a time.
  busy: boolean;
  refusal: string | null;
  onDiagnose: (alert: Alert) => void;
}) {
  const problem = !data
    ? error && `Nexus did not answer: ${error}.`
    : !data.configured
      ? "Nexus has no access to Grafana. Its README says how to give it."
      : data.error && `Grafana did not answer: ${data.error}.`;
  // An answer that is no longer arriving does not say that nothing is wrong now.
  const old = data && error;
  return (
    <section aria-labelledby="now">
      <h2 id="now">Now</h2>
      <div role="status">
        {problem ? (
          <>
            <p className="state bad">Not known</p>
            <p>{problem}</p>
          </>
        ) : !data ? (
          <p>Asking Grafana.</p>
        ) : (
          <>
            <p className={`state ${data.alerts.length > 0 ? "bad" : ""}`}>
              {data.alerts.length === 0
                ? "Nothing is wrong"
                : data.alerts.length === 1
                  ? "1 alert is firing"
                  : `${data.alerts.length} alerts are firing`}
            </p>
            <p>
              {old
                ? `This is the last answer. Nexus is not answering now: ${error}.`
                : "Grafana checks the lab every minute and sends each alert to Discord by itself, without waiting for anyone."}
            </p>
          </>
        )}
      </div>
      {data && data.alerts.length > 0 && (
        <ul className="firing">
          {data.alerts.map((alert) => (
            <Firing
              key={`${alert.name}-${alert.target}-${alert.starts_at}`}
              alert={alert}
              busy={busy}
              onDiagnose={administrator ? () => onDiagnose(alert) : null}
            />
          ))}
        </ul>
      )}
      {data && data.alerts.length > 0 && !administrator && (
        <p className="missing">Only an administrator can ask for a diagnosis.</p>
      )}
      {refusal && (
        <p className="missing bad" role="alert">
          The diagnosis did not start: {refusal}.
        </p>
      )}
    </section>
  );
}

function Runs({
  runs,
  open,
  onOpen,
}: {
  runs: RunSummary[];
  open: string;
  onOpen: (id: string) => void;
}) {
  const now = nowInSeconds();
  return (
    <nav className="runs" aria-label="Diagnoses">
      {runs.map((run) => (
        <button key={run.id} aria-pressed={run.id === open} onClick={() => onOpen(run.id)}>
          <b>{run.alert}</b>
          <span>
            {run.target}, {when(seconds(run.started_at), now)}
          </span>
          <span>{stateOfRun(run)}</span>
        </button>
      ))}
    </nav>
  );
}

function Diagnoses({
  data,
  error,
  open,
  run,
  onRun,
  onOpen,
  administrator,
}: {
  data: RunsResponse | null;
  error: string | null;
  open: string | null;
  run: CopilotRun | null;
  onRun: (run: CopilotRun) => void;
  onOpen: (id: string) => void;
  administrator: boolean;
}) {
  const runs = withRun(data?.runs ?? [], run);
  const shown = open ?? runs[0]?.id;
  return (
    <section aria-labelledby="diagnoses">
      <h2 id="diagnoses">Diagnoses</h2>
      <p>
        For when an alert is not clear. An administrator asks, and an AI agent looks into it: a language
        model that chooses for itself what to read in the lab, and then drafts what went wrong. It can
        be wrong and it can change nothing, so its text is sent only when a person approves it.
      </p>
      {!data && <p className="missing">{error ? `Nexus did not answer: ${error}.` : "Reading the diagnoses."}</p>}
      {data?.error && (
        <p className="missing">Earlier diagnoses could not be read from Azure: {data.error}.</p>
      )}
      {data && !data.error && !shown && <p className="missing">None was asked for yet.</p>}
      {runs.length > 1 && shown && (
        <Runs runs={runs} open={shown} onOpen={onOpen} />
      )}
      {shown && (
        <Diagnosis
          key={shown}
          id={shown}
          run={run}
          onRun={onRun}
          discord={data?.discord ?? false}
          administrator={administrator}
        />
      )}
    </section>
  );
}

// What is wrong in the lab now, and what the incident copilot made of it.
export function AlertsPage() {
  const alerts = usePolling(fetchAlerts, POLL_MS);
  const runs = usePolling(fetchRuns, RUNS_POLL_MS);
  const me = usePolling(fetchMe, ME_POLL_MS).data;
  const administrator = me?.roles.includes("administrator") ?? false;
  // The diagnosis a person opened or asked for. Until then, the newest.
  const [open, setOpen] = useState<string | null>(null);
  // The last run read, as it is now.
  const [run, setRun] = useState<CopilotRun | null>(null);
  const [asking, setAsking] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const running = runs.data?.running;
  const busy = asking || run?.status === "running" || (running != null && running !== run?.id);

  async function diagnose(alert: Alert) {
    setAsking(true);
    setRefusal(null);
    try {
      const { id } = await startRun(alert);
      setRun({ id, alert, started_at: new Date().toISOString(), status: "running" });
      setOpen(id);
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      document
        .getElementById("diagnoses")
        ?.scrollIntoView({ block: "start", behavior: calm ? "auto" : "smooth" });
    } catch (error) {
      setRefusal(error instanceof Error ? error.message : String(error));
    }
    setAsking(false);
  }

  return (
    <main className="page inside-page alerts-page">
      <section className="page-text">
        <ServiceModel id="alerts" hovered={false} />
        <h1>Alerts</h1>
        <p>What Grafana says is wrong in the lab, and help to understand it.</p>
        {alerts.data && (
          <div className="doors">
            <a href={alerts.data.grafana_url} target="_blank" rel="noopener">
              Rules in Grafana
            </a>
            {alerts.data.channels.map(({ label, url }) => (
              <a key={url} href={url} target="_blank" rel="noopener">
                {label}
              </a>
            ))}
          </div>
        )}
      </section>
      <div className="inside-content">
        <Now
          data={alerts.data}
          error={alerts.error}
          administrator={administrator}
          busy={busy}
          refusal={refusal}
          onDiagnose={diagnose}
        />
        <Diagnoses
          data={runs.data}
          error={runs.error}
          open={open}
          run={run}
          onRun={setRun}
          onOpen={setOpen}
          administrator={administrator}
        />
      </div>
    </main>
  );
}
