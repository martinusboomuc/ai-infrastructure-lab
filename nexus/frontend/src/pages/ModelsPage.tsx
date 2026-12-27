import { type CSSProperties, Fragment, useState } from "react";
import { type BankmlModel, type Bin, type Evidence, fetchBankmlModels, type ModelVersion } from "../api";
import {
  type Domain,
  DOMAINS,
  type Group,
  monthsOf,
  number,
  outOf100,
  sentence,
  WORDS,
} from "../bank/words";
import { changeOf, factsOf, rangesOf, strongestOf } from "../bank/facts";
import { hrefTo } from "../route";
import { ServiceModel } from "../stage/Stage";
import { usePolling } from "../usePolling";
import { TryCase } from "./TryCase";
import "./models.css";

const POLL_MS = 60_000;
// mlops ADR-0021: a version is measured in production once this many predictions have outcomes.
const MIN_LABELED = 500;

const KINDS: Record<string, string> = { scorecard: "Scorecard", lightgbm: "LightGBM" };
const GATES: Record<string, string> = { passed: "Passed", failed: "Failed" };

const day = (ms: number) =>
  new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const moment = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("en-GB", {
    timeZone: "Europe/Lisbon",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  });

function Results({ domain, model, version }: { domain: Domain; model: BankmlModel; version: ModelVersion }) {
  const words = WORDS[domain];
  const { performance, drift_detected, drift_last_run_s } = model.monitoring;
  const tested = version.metrics.roc_auc;
  const live = performance.measured === 1 ? performance.roc_auc : undefined;
  const area = live ?? tested;
  const { evidence } = model;
  return (
    <section aria-labelledby="results">
      <h2 id="results">How good it is</h2>
      <div className="results">
        <div>
          <b>{area === undefined ? "Not measured" : `${outOf100(area)} in 100`}</b>
          <h3>Tells the two apart</h3>
          <p>
            {words.apart}. A guess would do it in 50.
          </p>
          <p>
            {live !== undefined
              ? `ROC-AUC ${live.toFixed(3)} on ${number(performance.n_labeled ?? 0)} replayed ${words.many}, and ${tested?.toFixed(3)} in testing.`
              : `ROC-AUC ${tested?.toFixed(3)} in testing. Production is measured once ${MIN_LABELED} outcomes are known, and ${number(performance.n_labeled ?? 0)} are.`}
          </p>
        </div>
        {evidence && <Caught domain={domain} evidence={evidence} />}
        <div>
          <b className={drift_detected ? "bad" : ""}>
            {drift_detected === null ? "Not checked" : drift_detected ? "Changed" : "No change"}
          </b>
          <h3>In the cases it receives</h3>
          <p>
            {drift_detected === null
              ? "No check of the new cases has run yet."
              : drift_detected
                ? `New ${words.many} no longer look like the ones it learned from.`
                : `New ${words.many} still look like the ones it learned from.`}
            {drift_last_run_s !== null && ` Checked on ${moment(drift_last_run_s)}.`}
          </p>
        </div>
      </div>
    </section>
  );
}

function Caught({ domain, evidence }: { domain: Domain; evidence: Evidence }) {
  const { caught: name, many, wereBad } = WORDS[domain];
  const { groups, reviewed, caught, missed } = evidence;
  return (
    <div>
      <b>{outOf100(caught / (caught + missed))} in 100</b>
      <h3>{sentence(name)} caught</h3>
      <p>
        It sends the riskiest 1 in {Math.round(groups.test.rows / reviewed)} {many} to a person. In
        testing, those held {number(caught)} of the {number(caught + missed)} {name}.
      </p>
      <p>
        Of every 100 sent, {outOf100(caught / reviewed)} {wereBad}.
      </p>
    </div>
  );
}

const GROUPS: { id: Group; name: string; why: string; color: string }[] = [
  { id: "train", name: "Training", why: "The model learns from these.", color: "#8f63d8" },
  { id: "validation", name: "Validation", why: "Used to compare settings.", color: "#1f9f9f" },
  { id: "test", name: "Test", why: "Kept apart, to measure the result.", color: "#c9962a" },
];
const LEFT_OUT = "#8f9bc8";

function Data({ domain, evidence }: { domain: Domain; evidence: Evidence | null }) {
  const { data, many, wereBad } = WORDS[domain];
  const rows = evidence && GROUPS.map(({ id }) => evidence.groups[id].rows);
  const left = rows && data.total - rows.reduce((sum, count) => sum + count, 0);
  const share = (count: number) => `${((count / data.total) * 100).toFixed(1)}% of the data`;
  const color = (value: string) => ({ "--part": value }) as CSSProperties;
  return (
    <section aria-labelledby="data">
      <h2 id="data">The data behind it</h2>
      <p>
        {number(data.total)} {many}, from{" "}
        <a href={data.url} target="_blank" rel="noopener">
          {data.source}
        </a>
        . {data.about}
      </p>
      {evidence && rows && left !== null ? (
        <>
          <div className="split" aria-hidden="true">
            {GROUPS.map(({ id, color: value }, index) => (
              <i key={id} style={{ ...color(value), flexGrow: rows[index] }} />
            ))}
            <i className="left-out" style={{ ...color(LEFT_OUT), flexGrow: left }} />
          </div>
          <div className="parts">
            {GROUPS.map(({ id, name, why, color: value }) => (
              <div key={id} style={color(value)}>
                <h3>{name}</h3>
                <b>{number(evidence.groups[id].rows)}</b>
                <span>{share(evidence.groups[id].rows)}</span>
                <p>{why}</p>
                <p>
                  {monthsOf(data.windows[id])}. {(evidence.groups[id].positive_rate * 100).toFixed(1)}%{" "}
                  {wereBad}.
                </p>
              </div>
            ))}
            <div style={color(LEFT_OUT)}>
              <h3>Left out</h3>
              <b>{number(left)}</b>
              <span>{share(left)}</span>
              <p>{data.leftOut}</p>
            </div>
          </div>
        </>
      ) : (
        <p className="missing">MLflow did not give the run of this version, so its numbers are not shown.</p>
      )}
    </section>
  );
}

// The facts shown before the rest is asked for.
const FIRST = 8;

function Features({ domain, model }: { domain: Domain; model: BankmlModel | undefined }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { one, many, withheld } = WORDS[domain];
  const reasons = model?.reasons ?? null;
  const bins = model?.bins ?? null;
  const facts = factsOf(domain, reasons, model?.monitoring.feature_psi ?? {});
  return (
    <section aria-labelledby="features" className="facts">
      <h2 id="features">What it looks at</h2>
      <p>
        {facts.length} facts about each {one}. {withheld}
      </p>
      {reasons && (
        <p>
          For {reasons.cases} test cases, MLflow holds the {reasons.per_case} facts that moved the estimate
          most. The table counts how often each fact was one of them. The last column compares the {many} of
          the past week with the ones it learned from, and an alert is sent when half of the facts change.
        </p>
      )}
      {bins && <p>Choose a fact to see what its values do to the estimate.</p>}
      <table id="all-facts">
        <thead>
          <tr>
            <th scope="col">Fact</th>
            <th scope="col">Among the main reasons</th>
            <th scope="col">Since training</th>
          </tr>
        </thead>
        <tbody>
          {(all ? facts : facts.slice(0, FIRST)).map(({ id, name, group, count, psi }) => {
            const change = changeOf(psi);
            const ranges = bins?.[id];
            const row = (
              <tr title={id} className={open === id ? "open" : undefined}>
                <th scope="row">
                  {ranges ? (
                    <button
                      type="button"
                      aria-expanded={open === id}
                      aria-controls={`ranges-${id}`}
                      onClick={() => setOpen(open === id ? null : id)}
                    >
                      {name}
                    </button>
                  ) : (
                    name
                  )}
                  <span>{group}</span>
                </th>
                <td>
                  {reasons && count !== null ? (
                    <>
                      <i aria-hidden="true">
                        <i style={{ width: `${(count / reasons.cases) * 100}%` }} />
                      </i>
                      {count} in {reasons.cases}
                    </>
                  ) : (
                    "Not measured"
                  )}
                </td>
                <td>
                  {change === "Changed" ? <b className="bad">{change}</b> : (change ?? "Not measured")}
                  {psi !== null && <span>PSI {psi.toFixed(2)}</span>}
                </td>
              </tr>
            );
            return (
              <Fragment key={id}>
                {row}
                {bins && ranges && open === id && (
                  <tr id={`ranges-${id}`}>
                    <td colSpan={3} className="ranges">
                      <Ranges domain={domain} id={id} bins={ranges} strongest={strongestOf(bins)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <button type="button" className="more" aria-expanded={all} aria-controls="all-facts" onClick={() => setAll(!all)}>
        {all ? `Show the first ${FIRST}` : `Show all ${facts.length}`}
      </button>
    </section>
  );
}

function Ranges({
  domain,
  id,
  bins,
  strongest,
}: {
  domain: Domain;
  id: string;
  bins: Bin[];
  strongest: number;
}) {
  const { many, wereBad } = WORDS[domain];
  return (
    <>
      <p className="ends" aria-hidden="true">
        <span>Lowers the risk</span>
        <span>Raises the risk</span>
        <span>{sentence(wereBad)}</span>
      </p>
      <ul>
        {rangesOf(id, bins).map(({ name, effect, positive_rate }) => (
          <li key={name} className={effect > 0 ? "raises" : "lowers"}>
            <span>{name}</span>
            <i aria-hidden="true">
              <i style={{ width: `${(Math.abs(effect) / strongest) * 50}%` }} />
            </i>
            <span className="visually-hidden">{effect > 0 ? "Raises the risk." : "Lowers the risk."}</span>
            <span>
              {(positive_rate * 100).toFixed(1)}%<span className="visually-hidden"> {wereBad}</span>
            </span>
          </li>
        ))}
      </ul>
      <p>
        The bars are drawn to one scale for every fact, and show the effect when the other facts stay the
        same. The percentages are the {many} in training that {wereBad}, whatever their other facts were.
      </p>
    </>
  );
}

function Versions({ model }: { model: BankmlModel }) {
  return (
    <section aria-labelledby="versions">
      <h2 id="versions">Versions</h2>
      <p>
        Every version trained so far. Keeping track of them, testing each one and watching the one in
        use is called MLOps. A version reaches production only if it passes the checks, or if a person
        accepts it and writes why.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Checks before release</th>
            <th scope="col">ROC-AUC</th>
            <th scope="col">Registered</th>
          </tr>
        </thead>
        <tbody>
          {model.versions.map((version) => (
            <tr key={version.version}>
              <th scope="row">
                <a href={version.mlflow_url} target="_blank" rel="noopener">
                  Version {version.version}
                </a>
                <span>
                  {KINDS[version.model_type] ?? "Kind not recorded"}
                  {version.version === model.production_version && ", in production"}
                </span>
              </th>
              <td>
                {version.gate === "failed" ? (
                  <span className="bad">Failed</span>
                ) : (
                  (GATES[version.gate] ?? "Not run")
                )}
                {version.promotion && <span>{sentence(version.promotion)}.</span>}
              </td>
              <td>{version.metrics.roc_auc?.toFixed(3) ?? "–"}</td>
              <td>{day(version.created_ms)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// One of the bank's models: how good it is, a case to try on it, and what it was made from.
export function ModelsPage({ domain }: { domain: Domain }) {
  const { data: models, error } = usePolling(fetchBankmlModels, POLL_MS);
  const words = WORDS[domain];
  const model = models?.find((known) => known.domain === domain);
  const version = model?.versions.find((known) => known.version === model.production_version);
  return (
    <main className="page inside-page models-page">
      <section className="page-text">
        <nav className="choices" aria-label="Models">
          {DOMAINS.map((id) => (
            <a key={id} href={hrefTo("models", id)} aria-current={id === domain ? "page" : undefined}>
              {WORDS[id].cases}
            </a>
          ))}
        </nav>
        <ServiceModel id={words.object} hovered={false} />
        <h1>{words.title}</h1>
        <p>{model?.purpose}</p>
        {version && (
          <>
            <dl className="figures">
              <dt>In use</dt>
              <dd>Version {version.version}</dd>
              <dt>Kind</dt>
              <dd>{KINDS[version.model_type] ?? "Not recorded"}</dd>
              <dt>Registered</dt>
              <dd>{day(version.created_ms)}</dd>
            </dl>
            <div className="doors">
              <a href={version.mlflow_url} target="_blank" rel="noopener">
                Open in MLflow
              </a>
            </div>
          </>
        )}
      </section>
      <div className="inside-content">
        {!models && (
          <p role="status">
            {error ? `Nexus did not answer: ${error}.` : "Asking MLflow for the models."}
          </p>
        )}
        {model?.error && <p role="status">MLflow did not answer: {model.error}.</p>}
        {model && !model.error && !version && <p>No version is in production.</p>}
        {model && version && <Results domain={domain} model={model} version={version} />}
        <TryCase domain={domain} />
        {model && version && <Data domain={domain} evidence={model.evidence} />}
        <Features key={domain} domain={domain} model={model} />
        {model && model.versions.length > 0 && <Versions model={model} />}
      </div>
    </main>
  );
}
