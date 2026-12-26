import { expect, it } from "vitest";
import cases from "../../../ai-layer/evals/retrieval.yaml?raw";
import corpus from "../../../ai-layer/src/ailayer/corpus.py?raw";
import backend from "../../backend/app/ask.py?raw";
import {
  blocksOf,
  EXAMPLES,
  isReplaced,
  kindOf,
  MAX_QUESTION_CHARS,
  QUESTIONS_PER_DAY,
  textOf,
  titleOf,
} from "./answer";
import type { Source } from "./api";

const source = (label: string, more: Partial<Source> = {}): Source => ({
  label,
  title: "ADR-0005: Keep Terraform state in Azure",
  section: "Decision",
  url: "u",
  status: "Accepted",
  kind: "adr",
  passage: "",
  ...more,
});

it("turns the marks into the numbers of the sources, in the order they are listed", () => {
  const [block] = blocksOf("It is in **Blob** `state` [S3]. It is versioned [S1, S3].", [source("S3"), source("S1")]);
  expect(block.pieces).toEqual([
    { text: "It is in Blob " },
    { code: "state" },
    { source: 1 },
    { text: ". It is versioned" },
    { source: 2 },
    { source: 1 },
    { text: "." },
  ]);
});

it("leaves out a mark that has no source, and keeps lists apart", () => {
  expect(blocksOf("Two jobs [S9]:\n\n- one\n2. two", [])).toEqual([
    { item: false, pieces: [{ text: "Two jobs" }, { text: ":" }] },
    { item: true, pieces: [{ text: "one" }] },
    { item: true, pieces: [{ text: "two" }] },
  ]);
});

it("shows a section without its Markdown", () => {
  const passage = "1. **State** is in\n   [Azure](https://x).\n- It is\nversioned.\n\n```bash\nls\n```\n| A | B |\n| --- | --- |\n| `c` | d |";
  expect(textOf(passage)).toBe("1. State is in Azure.\nIt is versioned.\nls\nA, B\nc, d");
});

it("names every kind of document, and says when a decision was replaced", () => {
  const kinds = [...corpus.matchAll(/^\s+return "(\w+)"$/gm)].map(([, kind]) => kind);
  expect(kinds).toContain("adr");
  for (const kind of kinds) {
    expect(kindOf(source("S1", { kind })) === "Document").toBe(kind === "other");
  }
  expect(titleOf(source("S1"))).toBe("Keep Terraform state in Azure");
  expect(isReplaced(source("S1", { status: "Superseded by ADR-0009" }))).toBe(true);
  expect(isReplaced(source("S1"))).toBe(false);
});

it("has the backend's limits, and offers questions that the evaluation covers", () => {
  expect(backend).toContain(`QUESTIONS_PER_DAY = ${QUESTIONS_PER_DAY}\n`);
  expect(backend).toContain(`MAX_QUESTION_CHARS = ${MAX_QUESTION_CHARS}\n`);
  for (const example of EXAMPLES) expect(cases).toContain(`question: ${example}\n`);
});
