import { fetchBankmlModels, fetchPaymentNumbers, fetchStageNumbers, type Service } from "../api";
import { type Count, countAt, PATHS, paymentCountAt, RULES, type Step } from "../bank/path";
import { type Domain, DOMAINS, WORDS } from "../bank/words";
import { nowInSeconds } from "../inside";
import { hrefTo } from "../route";
import { ServiceModel } from "../stage/Stage";
import { usePolling } from "../usePolling";
import { type Choose, ServiceTile } from "./ServiceTile";
import { Thread } from "./Thread";
import "./decisions.css";

const NUMBERS_POLL_MS = 30_000;
const MODELS_POLL_MS = 300_000;

function StepItem({
  step,
  service,
  count,
  next,
  onChoose,
}: {
  step: Step;
  service: Service | undefined;
  count: Count | null;
  // How many wait for the step after this one. Null at the end.
  next: number | null;
  onChoose: Choose;
}) {
  return (
    <li>
      <div className="step-object">
        {service ? (
          <ServiceTile service={service} onChoose={onChoose} />
        ) : (
          step.object && <ServiceModel id={step.object} hovered={false} />
        )}
        {next !== null && <Thread waiting={next} />}
      </div>
      <div className="step-text">
        <h2>{step.title}</h2>
        <p>{step.text}</p>
      </div>
      {count && (
        <p className="count">
          <b>{count.number}</b> {count.text}
        </p>
      )}
    </li>
  );
}

function Path({
  domain,
  services,
  countOf,
  waitingFor,
  onChoose,
}: {
  domain: Domain;
  services: Service[];
  countOf: (step: number) => Count | null;
  waitingFor: (step: Step) => number;
  onChoose: Choose;
}) {
  const { steps } = PATHS[domain];
  return (
    <ol className={`path ${domain}`}>
      {steps.map((step, index) => (
        <StepItem
          key={step.title}
          step={step}
          service={services.find(({ id }) => id === step.service)}
          count={countOf(index)}
          next={index + 1 < steps.length ? waitingFor(steps[index + 1]) : null}
          onChoose={onChoose}
        />
      ))}
    </ol>
  );
}

// Said only while the numbers are missing or may be wrong.
function NumbersNote({ known, error }: { known: boolean; error: string | null }) {
  return (
    <p className="numbers" role="status">
      {error
        ? `${known ? "These numbers may be old" : "How many are waiting is not known"}. The Desk says: ${error}`
        : !known && "Asking the Desk how many are waiting."}
    </p>
  );
}

function LoanPath({ services, onChoose }: { services: Service[]; onChoose: Choose }) {
  const { data, error } = usePolling(fetchStageNumbers, NUMBERS_POLL_MS);
  const now = nowInSeconds();
  return (
    <>
      <NumbersNote known={data !== null} error={error} />
      <Path
        domain="credit"
        services={services}
        countOf={(step) => data && countAt(step, data, now)}
        waitingFor={({ waiting }) => (data && waiting && waiting !== "payments" ? data[waiting].count : 0)}
        onChoose={onChoose}
      />
    </>
  );
}

function PaymentPath({ services, onChoose }: { services: Service[]; onChoose: Choose }) {
  const { data, error } = usePolling(fetchPaymentNumbers, NUMBERS_POLL_MS);
  const models = usePolling(fetchBankmlModels, MODELS_POLL_MS).data;
  const evidence = models?.find(({ domain }) => domain === "fraud")?.evidence;
  const stopped = evidence
    ? Math.round((evidence.reviewed / evidence.groups.test.rows) * 100)
    : null;
  const now = nowInSeconds();
  return (
    <>
      <NumbersNote known={data !== null} error={error} />
      <Path
        domain="fraud"
        services={services}
        countOf={(step) => paymentCountAt(step, data, stopped, now)}
        waitingFor={({ waiting }) => (data && waiting ? data.waiting : 0)}
        onChoose={onChoose}
      />
    </>
  );
}

// What happens to a case from the moment it arrives, and how many wait at each step.
export function DecisionsPage({
  domain,
  services,
  onChoose,
}: {
  domain: Domain;
  services: Service[];
  onChoose: Choose;
}) {
  const { title, text } = PATHS[domain];
  const desk = services.find(({ id }) => id === "credit-desk")?.page;
  return (
    <main className="page decisions-page">
      <div className="page-text">
        <nav className="choices" aria-label="Decisions">
          {DOMAINS.map((id) => (
            <a key={id} href={hrefTo("decisions", id)} aria-current={id === domain ? "page" : undefined}>
              {WORDS[id].cases}
            </a>
          ))}
        </nav>
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="doors">
          {desk && (
            <a href={`${desk}/${domain}`} target="_blank" rel="noopener">
              Open the Desk
            </a>
          )}
          <a href={hrefTo("models", domain)}>See the model</a>
        </div>
      </div>
      {domain === "credit" ? (
        <LoanPath services={services} onChoose={onChoose} />
      ) : (
        <PaymentPath services={services} onChoose={onChoose} />
      )}
      <div className="rules">
        {RULES[domain].map((rule) => (
          <section key={rule.title}>
            <h2>{rule.title}</h2>
            <p>{rule.text}</p>
          </section>
        ))}
      </div>
    </main>
  );
}
