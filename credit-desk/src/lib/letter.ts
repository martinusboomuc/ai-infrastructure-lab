import type { Outcome } from "@/lib/application";

export const MAX_REASON = 2000;
export const MAX_REVIEWER = 100;

/** The draft is written for a bank employee and uses the model's words. This puts its two fixed
 * phrases in the applicant's terms, as a start for the analyst's own text. */
export function rewordDraft(summary: string): string {
  return summary
    .replace(/\btowards? a flag\b/gi, "against granting the credit")
    .replace(/\btowards? a pass\b/gi, "in favour of granting the credit");
}

/** The first of the model's words left in the text, which mean nothing to an applicant. The draft
 * writes "pass" in several ways ("a pass decision", "the decision to pass"), so the word itself is
 * refused. */
export function findModelTerm(reason: string): string | null {
  return /\b(flag(s|ged|ging)?|pass|normali[sz]ed)\b/i.exec(reason)?.[0] ?? null;
}

export interface Letter {
  subject: string;
  text: string;
}

/** Plain text only, so nothing typed in the reason can become markup. */
export function writeLetter(input: {
  name: string;
  applicantId: string;
  outcome: Outcome;
  reason: string;
}): Letter {
  const decision =
    input.outcome === "granted"
      ? "We can offer you the credit you asked for."
      : "We cannot offer you the credit you asked for.";
  return {
    subject: `Our decision on your credit application ${input.applicantId}`,
    text: [
      `Dear ${input.name},`,
      `We have reviewed your credit application ${input.applicantId}. ${decision}`,
      `The main reasons:\n${input.reason.trim()}`,
      "A model assessed your application, and a credit analyst made the decision.",
      "Kind regards,\nThe credit team",
      "This is a demonstration. The applicant is invented and no credit was requested or given.",
    ].join("\n\n"),
  };
}
