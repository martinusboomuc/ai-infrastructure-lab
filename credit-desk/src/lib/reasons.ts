import type { Area } from "@/lib/auth";

export const MAX_REASONS = 2000;

/** The draft is written for a bank employee and uses the model's words. This puts its fixed phrases
 * in the reader's terms, as a start for the analyst's own text. */
export function rewordDraft(area: Area, summary: string): string {
  if (area === "credit") {
    return summary
      .replace(/\btowards? a flag\b/gi, "against granting the credit")
      .replace(/\btowards? a pass\b/gi, "in favour of granting the credit");
  }
  return summary
    .replace(/\btowards? a flag\b/gi, "towards fraud")
    .replace(/\btowards? a pass\b/gi, "towards a normal payment")
    .replace(/\bto flag\b/gi, "to stop")
    .replace(/\bflagged\b/gi, "stopped")
    .replace(/\btransaction/g, "payment")
    .replace(/\bTransaction/g, "Payment");
}

/** The first of the model's words left in the text, which mean nothing to its reader. The draft
 * writes "pass" in several ways ("a pass decision", "the decision to pass"), so the word itself is
 * refused. */
export function findModelTerm(text: string): string | null {
  return /\b(flag(s|ged|ging)?|pass|normali[sz]ed)\b/i.exec(text)?.[0] ?? null;
}

/** What is wrong with the reasons, or null. The page asks while the analyst writes, and the server
 * asks again. `againstModel` is a decision the model did not point to. */
export function problemWith(text: string, draft: string, againstModel: boolean): string | null {
  const reasons = tidy(text);
  if (!reasons || reasons.length > MAX_REASONS) {
    return `Give the reasons, up to ${MAX_REASONS} characters.`;
  }
  if (againstModel && reasons === tidy(draft)) {
    return "You decide differently from the model. Rewrite the reasons so they support your decision.";
  }
  const term = findModelTerm(reasons);
  if (term) return `“${term}” is the model's word. Write it so the reader understands it.`;
  return null;
}

/** A form sends line breaks as CR LF. */
export function tidy(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}
