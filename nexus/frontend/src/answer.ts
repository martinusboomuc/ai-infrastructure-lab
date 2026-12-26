import type { Source } from "./api";

// Both are the backend's (nexus/backend/app/ask.py), which checks them.
export const QUESTIONS_PER_DAY = 50;
export const MAX_QUESTION_CHARS = 300;

// From the evaluation (ai-layer/evals/retrieval.yaml), so each one is known to have an answer.
export const EXAMPLES = [
  "Can the incident copilot post to Discord on its own?",
  "The BankML drift alert fired for credit. Does that mean the model got worse?",
  "How does GitHub Actions deploy the BankML API to Azure without a stored client secret?",
  "How do workloads on k3s authenticate to Azure?",
];

// What `ailayer.ask` does with a question, in order (docs/decisions/0012).
export const HOW = [
  {
    title: "Search by meaning",
    text: "The question is turned into numbers that stand for what it means. Azure AI Search finds the closest sections.",
  },
  {
    title: "Stop if nothing fits",
    text: "When no section is close enough, it says so. The language model is not asked.",
  },
  {
    title: "Write the answer",
    text: "The language model, GPT-4.1 mini, gets the question and those sections, and is told to use nothing else.",
  },
  {
    title: "Check the sources",
    text: "Each statement must name the section it rests on. If one does not, the answer is not shown.",
  },
];

// A run of text, a name written as code, or the number of a source.
export type Piece = { text: string } | { code: string } | { source: number };
export interface Block {
  item: boolean;
  pieces: Piece[];
}

const MARKER = /\[(S\d+(?:\s*,\s*S\d+)*)\]/;
const PARTS = new RegExp(`\\s*${MARKER.source}|\`([^\`]+)\``, "g");
const ITEM = /^\s*(?:[-*]|\d+\.)\s+/;

const plain = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, "$1");

function piecesOf(line: string, sources: Source[]): Piece[] {
  const pieces: Piece[] = [];
  let end = 0;
  for (const match of line.matchAll(PARTS)) {
    if (match.index > end) pieces.push({ text: plain(line.slice(end, match.index)) });
    if (match[2]) {
      pieces.push({ code: match[2] });
    } else {
      for (const label of match[1].split(",")) {
        const at = sources.findIndex((source) => source.label === label.trim());
        // The model was given more sections than it cites. A mark for one of those has no sheet.
        if (at >= 0) pieces.push({ source: at + 1 });
      }
    }
    end = match.index + match[0].length;
  }
  if (end < line.length) pieces.push({ text: plain(line.slice(end)) });
  return pieces;
}

// The answer as paragraphs and list items, with its marks as the numbers of the sources.
export function blocksOf(answer: string, sources: Source[]): Block[] {
  return answer
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => ({
      item: ITEM.test(line),
      pieces: piecesOf(line.replace(ITEM, ""), sources),
    }));
}

// A section of Markdown as plain text: a sheet shows what it says, not how it was written.
export function textOf(passage: string): string {
  return passage
    .replace(/^```.*$/gm, "")
    // Lines are broken for the editor. Only a blank line, a list item or a table row starts one.
    .replace(/([^\n])\n(?![ \t]*(?:\n|[-*] |\d+\. |\|))[ \t]*/g, "$1 ")
    .replace(/^[ \t]*\|[ \t:|-]+\|[ \t]*\n?/gm, "")
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_, row: string) => row.split("|").map((cell) => cell.trim()).join(", "))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^#+\s+/gm, "")
    .replace(/^(\s*)[-*]\s+/gm, "$1")
    .replace(/[*`]/g, "")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const KINDS: Record<string, string> = {
  adr: "Decision record",
  runbook: "Runbook",
  model_card: "Model card",
  roadmap: "Roadmap",
  architecture: "Architecture",
  readme: "README",
};

export const kindOf = ({ kind }: Source) => KINDS[kind] ?? "Document";

// "ADR-0005: Keep Terraform state in Azure" without its number, which is of use only to its author.
export const titleOf = ({ title }: Source) => title.replace(/^ADR-\d+:\s*/, "");

export const isReplaced = ({ status }: Source) => /^superseded/i.test(status);
