import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { type ExamplesResponse, fetchExamples, predict, type Prediction } from "../api";
import {
  choiceName,
  type Edits,
  type Field,
  type Fields,
  FORMS,
  withEdits,
} from "../bank/form";
import { untilReady } from "../bank/ready";
import { type Domain, featuresOf, percent, sentence, WORDS } from "../bank/words";

function Control({
  field,
  value,
  onChange,
}: {
  field: Field;
  value: string;
  onChange: (value: string) => void;
}) {
  const { input } = field;
  const common = {
    value,
    onChange: (event: { currentTarget: { value: string } }) => onChange(event.currentTarget.value),
  };
  if (input.kind === "choice") {
    const options = input.options.includes(value) ? input.options : [value, ...input.options];
    return (
      <select {...common}>
        {options.map((option) => (
          <option key={option} value={option}>
            {choiceName(option)}
          </option>
        ))}
      </select>
    );
  }
  if (input.kind === "score") {
    return (
      <span className="slider">
        <input {...common} type="range" min={0} max={1} step={0.01} value={value === "" ? 0.5 : value} />
        <output>{value === "" ? "Not given" : Number(value).toFixed(2)}</output>
      </span>
    );
  }
  if (input.kind === "time") return <input {...common} type="datetime-local" required />;
  return (
    <span className="with-unit">
      <input
        {...common}
        type="number"
        step="any"
        min={input.min}
        max={input.max}
        required={!input.optional}
        placeholder={input.optional}
      />
      {input.unit && <i>{input.unit}</i>}
    </span>
  );
}

function Answer({ domain, answer, end }: { domain: Domain; answer: Prediction; end: string }) {
  const { flagged, passed, score } = FORMS[domain];
  const names = featuresOf(domain);
  // Wide enough to see both the case and the limit, which are often under 10%.
  const widest = Math.min(1, Math.max(answer.threshold * 2.6, answer.score * 1.15, 0.02));
  const limit = (answer.threshold / widest) * 100;
  const strongest = Math.max(...answer.reason_codes.map((code) => Math.abs(code.shap_value)), 1e-9);
  const place = { "--limit": `${limit}%`, "--case": `${(answer.score / widest) * 100}%` };
  return (
    <>
      <h3>{answer.decision === "flag" ? flagged : passed}</h3>
      <p className={`score ${answer.score < 0.001 || answer.score > 0.999 ? "long" : ""}`}>{percent(answer.score)}</p>
      <p>{score}</p>
      <div className="scale" style={place as CSSProperties}>
        <div aria-hidden="true">
          <i />
          <b />
        </div>
        <p>To a person from {percent(answer.threshold)}</p>
      </div>
      <h4>What moved it</h4>
      <ul className="reasons">
        {answer.reason_codes.map(({ feature, shap_value }) => (
          <li key={feature} className={shap_value > 0 ? "raises" : "lowers"}>
            <span>
              {names[feature] ?? feature}
              <span className="visually-hidden">
                {shap_value > 0 ? " raises the risk" : " lowers the risk"}
              </span>
            </span>
            <i style={{ width: `${(Math.abs(shap_value) / strongest) * 100}%` }} />
          </li>
        ))}
      </ul>
      <p className="ends" aria-hidden="true">
        <span>Lowers the risk</span>
        <span>Raises the risk</span>
      </p>
      <p className="end">
        {end} Answered by version {answer.model_version}, and logged as a test.
      </p>
    </>
  );
}

// Real cases kept apart from training, to change and send to the version in production.
export function TryCase({ domain }: { domain: Domain }) {
  const [cases, setCases] = useState<ExamplesResponse["examples"] | null>(null);
  const [unread, setUnread] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [edits, setEdits] = useState<Edits>({});
  const [answer, setAnswer] = useState<Prediction | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  // Answers that arrive after the case has changed are not about what is on the page.
  const question = useRef(0);

  // Wakes the model while the case is being read. If that fails, asking says so.
  useEffect(() => {
    untilReady().catch(() => {});
  }, []);

  useEffect(() => {
    let left = false;
    fetchExamples(domain).then(
      ({ examples }) => !left && setCases(examples),
      (error: Error) => !left && setUnread(error.message),
    );
    return () => {
      left = true;
    };
  }, [domain]);

  const words = WORDS[domain];
  const form = FORMS[domain];
  const current = cases?.[index];
  const changed = Object.keys(edits).length > 0;

  function change(next: Edits) {
    question.current++;
    setEdits(next);
    setAnswer(null);
    setFailure(null);
    setAsking(false);
  }
  function move(step: number) {
    if (!cases) return;
    setIndex((index + step + cases.length) % cases.length);
    change({});
  }
  // The button is at the end of the form. The answer is beside its start, or under it on a phone.
  function showPanel() {
    const element = panel.current;
    if (!element) return;
    const beside = getComputedStyle(element).position === "sticky";
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    (beside ? element.parentElement : element)?.scrollIntoView({
      block: "start",
      behavior: calm ? "auto" : "smooth",
    });
  }
  async function ask(event: FormEvent) {
    event.preventDefault();
    if (!current || asking) return;
    const asked = ++question.current;
    setAnswer(null);
    setFailure(null);
    setAsking(true);
    showPanel();
    try {
      await untilReady();
      if (asked !== question.current) return;
      const found = await predict(domain, withEdits(domain, current.request, edits));
      if (asked === question.current) setAnswer(found);
    } catch (error) {
      if (asked === question.current) setFailure(error instanceof Error ? error.message : String(error));
    }
    if (asked === question.current) setAsking(false);
  }

  const values = current?.request[form.part] as Fields | undefined;
  return (
    <section aria-labelledby="try">
      <h2 id="try">Try a case</h2>
      <p>
        {sentence(words.many)} it never learned from. Change anything, and ask the version in production.
      </p>
      {!current || !values ? (
        <p className="missing" role="status">
          {unread ? `The cases could not be read: ${unread}.` : "Reading the cases."}
        </p>
      ) : (
        <div className="try">
          <form onSubmit={ask}>
            <div className="case">
              <button type="button" onClick={() => move(-1)} aria-label="Previous case">
                Previous
              </button>
              <span role="status">
                Case {index + 1} of {cases.length}
              </span>
              <button type="button" onClick={() => move(1)} aria-label="Next case">
                Next
              </button>
            </div>
            {form.groups.map(({ title, fields }) => (
              <fieldset key={title}>
                <legend>{title}</legend>
                {fields.map((field) => (
                  <label key={field.name} className={field.input.kind === "score" ? "whole" : ""}>
                    <span>{field.name}</span>
                    <Control
                      field={field}
                      value={edits[field.name] ?? field.read(values)}
                      onChange={(value) => change({ ...edits, [field.name]: value })}
                    />
                  </label>
                ))}
              </fieldset>
            ))}
            <p className="history">{form.history(current.request)}</p>
            <div className="ask">
              <button type="submit" disabled={asking}>
                Ask the model
              </button>
              {changed && (
                <button type="button" onClick={() => change({})}>
                  Undo my changes
                </button>
              )}
            </div>
          </form>
          <div className="answer" aria-live="polite" ref={panel}>
            {answer ? (
              <Answer
                domain={domain}
                answer={answer}
                end={
                  changed
                    ? "You changed this case, so nobody knows how it would have ended."
                    : `What happened: ${current.outcome === 1 ? words.bad : words.good}.`
                }
              />
            ) : failure ? (
              <p>No answer: {failure}.</p>
            ) : asking ? (
              <p>
                Asking the model. It sleeps when nobody uses it and can take a few minutes to start.
                The answer appears here by itself.
              </p>
            ) : (
              <p>The answer appears here, with the reasons behind it.</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
