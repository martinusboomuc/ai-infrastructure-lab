import type { CopilotRun, RunStatus, RunSummary } from "./api";

// The copilot's tools (ai-layer/src/ailayer/tools.py), by what a person would say it read.
export const TOOLS: Record<string, string> = {
  get_firing_alerts: "The alerts that are firing",
  get_service_health: "The state of the services",
  get_model_metrics: "The models' measurements",
  search_docs: "The lab's documentation",
};

const STATES: Record<RunStatus, string> = {
  running: "Being written",
  draft: "Waiting for a person",
  rejected: "Stopped by the checks",
  incomplete: "Not finished",
  failed: "Failed",
};

// Where a diagnosis stands, from being written to what a person decided.
export function stateOfRun({ status, review, sent }: Pick<RunSummary, "status" | "review" | "sent">) {
  if (review === "reject") return "Rejected";
  if (review === "approve") return sent ? "Approved and sent" : "Approved, not sent";
  return STATES[status];
}

export const summaryOf = ({ id, started_at, alert, status, review }: CopilotRun): RunSummary => ({
  id,
  started_at,
  alert: alert.name,
  target: alert.target,
  status,
  review: review?.decision ?? null,
  sent: review?.sent ?? null,
});

// The list with the run on screen as it is now, which the list only learns at its next poll.
export function withRun(runs: RunSummary[], run: CopilotRun | null): RunSummary[] {
  if (!run) return runs;
  const known = runs.some(({ id }) => id === run.id);
  return known
    ? runs.map((other) => (other.id === run.id ? summaryOf(run) : other))
    : [summaryOf(run), ...runs];
}

// The copilot's own limit (ailayer.copilot), shown so an edit can stay under it.
export const MAX_MESSAGE_CHARS = 1800;

// Why there is no draft to read, for the runs that end without one.
export const ENDINGS: Partial<Record<RunStatus, string>> = {
  rejected:
    "The draft did not pass the checks, for example because it cited something it had not read. It is not shown, and nothing was sent.",
  incomplete: "It reached its limit of time or questions before it had a draft. Nothing was sent.",
  failed: "It stopped with an error. Nothing was sent.",
};

const SEVERITIES: Record<string, string> = { critical: "Critical", warning: "Warning" };
export const severityName = (severity: string) => SEVERITIES[severity] ?? severity;
