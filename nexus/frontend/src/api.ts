export interface HostHealth {
  cpu_pct: number | null;
  memory_pct: number | null;
  disk_pct: number | null;
  up: boolean | null;
  memory_total_bytes: number | null;
  memory_used_bytes: number | null;
  disk_total_bytes: number | null;
  disk_used_bytes: number | null;
  // The physical server's second disk.
  hdd_total_bytes: number | null;
  hdd_used_bytes: number | null;
}

export interface QuickLink {
  label: string;
  url: string;
}

// The city a device is nearest to, as far as Tailscale's relays tell. Never an address.
export interface Place {
  name: string;
  latitude: number;
  longitude: number;
}

export interface TopologyNode {
  id: string;
  label: string;
  type: "host" | "vm" | "laptop" | "phone";
  parent: string | null;
  online: boolean;
  tailscale_ip: string | null;
  health: HostHealth | null;
  place: Place | null;
}

// Always relative: in production nginx reverse-proxies /api/ to the backend container by its
// Compose service name (see nginx.conf); in dev, Vite's own server.proxy does the equivalent
// (see vite.config.ts). The frontend's own code never needs to know the backend's real address.
// Who is signed in (docs/decisions/0022). It only decides which buttons to show; the backend checks
// the role again on every action.
export interface Me {
  name: string;
  roles: string[];
}

export async function fetchMe(): Promise<Me> {
  const response = await fetch("/api/me");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

export async function fetchTopology(): Promise<TopologyNode[]> {
  const response = await fetch("/api/topology");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  const data = await response.json();
  return data.nodes;
}

export interface Decision {
  alternative: string;
  reason: string;
  adr: QuickLink;
}

// A live value the backend reads for a service, such as the BankML model's ROC-AUC.
export interface Fact {
  label: string;
  value: string;
}

export interface Service {
  id: string;
  name: string;
  // A machine's id, "azure" or "outside".
  place: string;
  description: string;
  readme: string;
  // The service's own page. Null when it has none, or none a person should open.
  page: string | null;
  decision: Decision | null;
  status: "up" | "down" | "unknown";
  facts: Fact[];
}

export async function fetchServices(): Promise<Service[]> {
  const response = await fetch("/api/services");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  const data = await response.json();
  return data.services;
}

// When this browser got the answer, in seconds: what "3 days ago" is counted from.
interface Read {
  read_at: number;
}

export interface Container {
  name: string;
  title: string;
  text: string;
  // Null when nothing measures the containers.
  running: boolean | null;
  memory_bytes: number | null;
  cpu_cores: number | null;
  started_at: number | null;
}

export async function fetchContainers(): Promise<Read & { containers: Container[] }> {
  const response = await fetch("/api/inside/docker");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return { ...(await response.json()), read_at: Date.now() / 1000 };
}

export interface Job {
  name: string;
  title: string;
  text: string;
  state: "succeeded" | "failed" | "running" | "paused" | "waiting";
  last_run: number | null;
  next_run: number | null;
}

export interface Cluster {
  version: string | null;
  system: string | null;
  // Null when Argo CD's state is not measured.
  pods: number | null;
  apps: {
    name: string;
    title: string;
    text: string;
    health: string;
    synced: boolean;
    pods: number;
  }[];
  jobs: Job[];
  volumes: { name: string; title: string; size_bytes: number }[];
}

export async function fetchCluster(): Promise<Read & Cluster> {
  const response = await fetch("/api/inside/k3s");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return { ...(await response.json()), read_at: Date.now() / 1000 };
}

// A null is a number nobody measured.
export interface Database {
  version: string | null;
  started_at: number | null;
  size_bytes: number | null;
  connections: number | null;
  max_connections: number | null;
  // Of all the reads, the share that did not need the disk.
  memory_share: number | null;
  last_copy_at: number | null;
  parts: { name: string; title: string; text: string; size_bytes: number }[];
}

export async function fetchDatabase(): Promise<Read & Database> {
  const response = await fetch("/api/inside/postgres");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return { ...(await response.json()), read_at: Date.now() / 1000 };
}

export interface Alert {
  name: string;
  folder: string;
  severity: string;
  target: string;
  summary: string;
  starts_at: string;
  silenced: boolean;
  // The rule's runbook in docs/runbooks/alerts/, empty for rules without one.
  runbook_url: string;
}

export interface AlertsResponse {
  configured: boolean;
  alerts: Alert[];
  channels: QuickLink[];
  grafana_url: string;
  error: string | null;
}

export async function fetchAlerts(): Promise<AlertsResponse> {
  const response = await fetch("/api/alerts");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

// BankML's registered models, read live from the MLflow registry and the monitoring gauges.
export interface ModelVersion {
  version: string;
  aliases: string[];
  created_ms: number;
  model_type: string;
  gate: string;
  gate_reasons: string[];
  promotion: string;
  metrics: Partial<Record<"pr_auc" | "roc_auc" | "recall_at_target_fpr" | "expected_cost", number>>;
  description: string;
  mlflow_url: string;
}

// What the training run of the version in production recorded.
export interface Evidence {
  groups: Record<"train" | "validation" | "test", { rows: number; positive_rate: number }>;
  // Test cases sent to a person, and how many of the real defaults or frauds were among them.
  reviewed: number;
  caught: number;
  missed: number;
}

// How often each feature was among the strongest reasons, over the test cases that were explained.
export interface Reasons {
  cases: number;
  per_case: number;
  counts: Record<string, number>;
}

// One range of a feature in a scorecard, over the training cases.
export type Bin = ({ from: number | null; to: number | null } | { values: string[] } | { missing: true }) & {
  share: number;
  positive_rate: number;
  // What it adds to the estimate, or takes from it, compared with the average case.
  effect: number;
};

export interface Monitoring {
  performance: Partial<
    Record<
      "measured" | "n_labeled" | "n_positive" | "roc_auc" | "test_roc_auc" | "roc_auc_drop",
      number
    >
  >;
  drift_detected: boolean | null;
  drift_last_run_s: number | null;
  // How far each feature is from the training data, in the last drift check.
  feature_psi: Record<string, number>;
}

export interface BankmlModel {
  domain: string;
  title: string;
  purpose: string;
  registered_name: string;
  production_version: string | null;
  versions: ModelVersion[];
  monitoring: Monitoring;
  // Null when MLflow did not give the run.
  evidence: Evidence | null;
  reasons: Reasons | null;
  // By feature. Null for a model that is not a scorecard.
  bins: Record<string, Bin[]> | null;
  error: string | null;
}

export async function fetchBankmlModels(): Promise<BankmlModel[]> {
  const response = await fetch("/api/bankml/models");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  const data = await response.json();
  return data.models;
}

// A case to try (mlops ADR-0025): held-out requests with their known outcome, and a
// prediction from the production model sent as test traffic.
export interface Example {
  id: string;
  outcome: number;
  request: Record<string, unknown>;
}

export interface ExamplesResponse {
  domain: string;
  id_field: string;
  examples: Example[];
}

export interface Prediction {
  request_id: string;
  model_version: string;
  score: number;
  decision: "flag" | "pass";
  threshold: number;
  reason_codes: { feature: string; shap_value: number }[];
}

async function detailOf(response: Response): Promise<string> {
  if (response.status === 401) {
    return "your session has ended. Reload the page to sign in again";
  }
  try {
    const body = await response.json();
    return typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
  } catch {
    return `${response.status}`;
  }
}

export async function fetchExamples(domain: string): Promise<ExamplesResponse> {
  const response = await fetch(`/api/bankml/examples/${domain}`);
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

// Whether the BankML API is awake. Asking also wakes it.
export async function fetchReady(): Promise<boolean> {
  const response = await fetch("/api/bankml/ready");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return (await response.json()).ready;
}

export async function predict(
  domain: string,
  request: Record<string, unknown>,
): Promise<Prediction> {
  const response = await fetch(`/api/bankml/predict/${domain}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

// The incident copilot (docs/decisions/0014). A run drafts a diagnosis and a Discord message for
// one firing alert; a person approves, edits or rejects the message, and only an approval sends.
export type RunStatus = "running" | "draft" | "rejected" | "incomplete" | "failed";

export interface RunSummary {
  id: string;
  started_at: string;
  alert: string;
  target: string;
  status: RunStatus;
  review: "approve" | "reject" | null;
  sent: boolean | null;
}

export interface RunsResponse {
  runs: RunSummary[];
  running: string | null;
  stored: boolean;
  discord: boolean;
  error: string | null;
}

export interface Draft {
  diagnosis: string;
  likely_cause: string;
  evidence: { call: string; fact: string }[];
  runbook: string;
  next_steps: string[];
  discord_message: string;
}

export interface ToolCallRecord {
  label: string;
  name: string;
  arguments: Record<string, unknown>;
  duration_ms: number;
  result_chars: number;
  truncated: boolean;
  error: string;
}

export interface RunReview {
  decision: "approve" | "reject";
  // Missing from runs reviewed before Nexus had a sign-in.
  reviewed_by?: string;
  reviewed_at: string;
  message: string | null;
  edited: boolean;
  sent: boolean;
  outcome: string;
}

export interface CopilotRun {
  id: string;
  started_at: string;
  alert: Alert;
  status: RunStatus;
  draft?: Draft | null;
  reason?: string;
  tool_calls?: ToolCallRecord[];
  model_calls?: { model: string; latency_ms: number }[];
  tokens?: { prompt: number; completion: number };
  duration_ms?: number;
  // Set when Azure did not take the record.
  store_error?: string;
  started_by?: string;
  review?: RunReview | null;
}

export async function fetchRuns(): Promise<RunsResponse> {
  const response = await fetch("/api/copilot/runs");
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

export async function fetchRun(id: string): Promise<CopilotRun> {
  const response = await fetch(`/api/copilot/runs/${id}`);
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

export async function startRun(alert: Alert): Promise<{ id: string }> {
  const response = await fetch("/api/copilot/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: alert.name, target: alert.target, starts_at: alert.starts_at }),
  });
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

export async function reviewRun(
  id: string,
  decision: "approve" | "reject",
  message: string | null,
): Promise<CopilotRun> {
  const response = await fetch(`/api/copilot/runs/${id}/review`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision, message }),
  });
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

// How many cases are at each step in the Desk, which answers this itself (docs/decisions/0025).
// Numbers only: Nexus never learns whose they are.
async function fetchDeskNumbers(path: string) {
  const response = await fetch(`/desk/api/${path}`);
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}

export type Stage = "New" | "Scored" | "Decided" | "Letter sent";
export type StageNumbers = Record<Stage, { count: number; oldest: string | null }>;

export async function fetchStageNumbers(): Promise<StageNumbers> {
  return (await fetchDeskNumbers("numbers")).stages;
}

export interface PaymentNumbers {
  waiting: number;
  released: number;
  blocked: number;
  // When the payment that has waited longest was stopped.
  oldest: string | null;
}

export async function fetchPaymentNumbers(): Promise<PaymentNumbers> {
  return (await fetchDeskNumbers("numbers/payments")).payments;
}

// A section of the documentation that an answer rests on.
export interface Source {
  label: string;
  title: string;
  section: string;
  url: string;
  // Of a decision: "Accepted", or that another one replaced it.
  status: string;
  kind: string;
  passage: string;
}

export interface Answer {
  question: string;
  // "rejected" is an answer that failed its checks. It is never shown.
  status: "answered" | "unknown" | "rejected";
  answer: string;
  sources: Source[];
  // How many questions this person can still ask today.
  left: number;
}

export async function askTheLab(question: string): Promise<Answer> {
  const response = await fetch("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question }),
  });
  if (!response.ok) {
    throw new Error(await detailOf(response));
  }
  return response.json();
}
