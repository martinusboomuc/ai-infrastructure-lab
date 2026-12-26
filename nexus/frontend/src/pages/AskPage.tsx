import { type FormEvent, useRef, useState } from "react";
import {
  blocksOf,
  EXAMPLES,
  HOW,
  isReplaced,
  kindOf,
  MAX_QUESTION_CHARS,
  type Piece,
  QUESTIONS_PER_DAY,
  textOf,
  titleOf,
} from "../answer";
import { type Answer, askTheLab, type Source } from "../api";
import { ServiceModel } from "../stage/Stage";
import { Weave } from "./Weave";
import "./ask.css";

function Text({ piece, onPoint }: { piece: Piece; onPoint: (source: number | null) => void }) {
  if ("text" in piece) return piece.text;
  if ("code" in piece) return <code>{piece.code}</code>;
  const { source } = piece;
  return (
    <button
      className="cite"
      aria-label={`Source ${source}`}
      onPointerEnter={() => onPoint(source)}
      onPointerLeave={() => onPoint(null)}
      onFocus={() => onPoint(source)}
      onBlur={() => onPoint(null)}
      onClick={() => {
        const sheet = document.getElementById(`source-${source}`);
        sheet?.scrollIntoView({ block: "nearest" });
        sheet?.focus({ preventScroll: true });
      }}
    >
      {source}
    </button>
  );
}

function Sheet({ source, number, raised }: { source: Source; number: number; raised: boolean }) {
  return (
    <li id={`source-${number}`} tabIndex={-1} className={raised ? "source raised" : "source"}>
      <Weave seed={number} />
      <p className="source-kind">
        <span>
          {kindOf(source)}
          {isReplaced(source) && ", replaced since"}
        </span>
        <b>{number}</b>
      </p>
      <h3>{titleOf(source)}</h3>
      {source.section !== source.title && <p className="source-section">{source.section}</p>}
      <p className="source-text">{textOf(source.passage)}</p>
      <a href={source.url} target="_blank" rel="noopener">
        Read it on GitHub
      </a>
    </li>
  );
}

function Found({ answer }: { answer: Answer }) {
  const [pointed, setPointed] = useState<number | null>(null);
  if (answer.status !== "answered") {
    return (
      <div className="reply">
        <h2>{answer.question}</h2>
        <p className="answer-text">
          {answer.status === "unknown"
            ? "The documentation does not answer this."
            : "There is no answer to show."}
        </p>
        <p>
          {answer.status === "unknown"
            ? "Try other words, or ask how something in the lab works or why it was chosen."
            : "The one the model wrote failed its checks. Ask in other words."}
        </p>
      </div>
    );
  }
  return (
    <div className="reply">
      <h2>{answer.question}</h2>
      {blocksOf(answer.answer, answer.sources).map(({ item, pieces }, index) => (
        <p key={index} className={item ? "answer-text item" : "answer-text"}>
          {pieces.map((piece, at) => (
            <Text key={at} piece={piece} onPoint={setPointed} />
          ))}
        </p>
      ))}
      <h3 className="rests">{answer.sources.length === 1 ? "It rests on this" : "It rests on these"}</h3>
      <ol className="sources">
        {answer.sources.map((source, index) => (
          <Sheet key={source.label} source={source} number={index + 1} raised={pointed === index + 1} />
        ))}
      </ol>
    </div>
  );
}

// A question about the lab, answered from its own documentation (docs/decisions/0027).
export function AskPage() {
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  async function ask(text: string) {
    if (asking || !text.trim()) return;
    // It becomes the heading of its answer, and the field is free for the next one.
    setQuestion("");
    setAsking(text);
    setAnswer(null);
    setError(null);
    try {
      setAnswer(await askTheLab(text));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setQuestion(text);
    }
    setAsking(null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!question.trim()) field.current?.focus();
    void ask(question);
  }

  return (
    <main className="page inside-page ask-page">
      <div className="page-text">
        <ServiceModel id="ai-search" hovered={asking !== null} />
        <h1>Ask the lab</h1>
        <p>
          This is RAG, retrieval-augmented generation. It finds the right sections of the lab's own
          documentation, and a language model answers from those alone.
        </p>
      </div>
      <div className="inside-content">
        <form onSubmit={submit}>
          <label htmlFor="question">Your question</label>
          <div className="question">
            <input
              id="question"
              ref={field}
              value={question}
              maxLength={MAX_QUESTION_CHARS}
              autoComplete="off"
              enterKeyHint="send"
              aria-describedby="question-note"
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button disabled={asking !== null}>Ask</button>
          </div>
          <p id="question-note">
            {answer
              ? `You can ask ${answer.left} more today. `
              : `Up to ${QUESTIONS_PER_DAY} questions a day. `}
            A language model in Azure reads them, so leave out personal data. Nexus does not keep them.
          </p>
        </form>
        <div role="status">
          {asking !== null && (
            <div className="reply reading">
              <h2>{asking}</h2>
              <p className="answer-text">Reading the documentation.</p>
            </div>
          )}
          {error && (
            <p className="refused">
              <em>There is no answer: {error}.</em>
            </p>
          )}
          {answer && <Found key={answer.question} answer={answer} />}
        </div>
        {asking === null && !answer && (
          <>
            <section className="examples" aria-labelledby="examples">
              <h2 id="examples">For example</h2>
              <ul>
                {EXAMPLES.map((example) => (
                  <li key={example}>
                    <button onClick={() => void ask(example)}>{example}</button>
                  </li>
                ))}
              </ul>
            </section>
            <section className="how" aria-labelledby="how">
              <h2 id="how">How it finds an answer</h2>
              <Weave seed={2} />
              <ol>
                {HOW.map(({ title, text }) => (
                  <li key={title}>
                    <h3>{title}</h3>
                    <p>{text}</p>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
