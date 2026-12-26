import type { Outcome } from "@/lib/application";

/** The letter's own sentences. The page shows them around the reasons, and the email is made of the
 * same ones, so what the analyst reads is what goes out. */
export const ANSWERS: Record<Outcome, string> = {
  granted: "We can offer you the credit you asked for.",
  declined: "We cannot offer you the credit you asked for.",
};

export const greeting = (name: string) => `Dear ${name},`;
export const opening = (applicantId: string) =>
  `We have reviewed your credit application ${applicantId}.`;
export const REASONS = "The main reasons:";
export const WHO_DECIDED =
  "A model assessed your application, and a credit analyst made the decision.";
export const REGARDS = ["Kind regards,", "The credit team"] as const;
export const DEMONSTRATION =
  "This is a demonstration. The applicant is invented and no credit was requested or given.";

export interface Letter {
  subject: string;
  text: string;
}

/** Plain text only, so nothing typed in the reasons can become markup. */
export function writeLetter(input: {
  name: string;
  applicantId: string;
  outcome: Outcome;
  reason: string;
}): Letter {
  return {
    subject: `Our decision on your credit application ${input.applicantId}`,
    text: [
      greeting(input.name),
      `${opening(input.applicantId)} ${ANSWERS[input.outcome]}`,
      `${REASONS}\n${input.reason.trim()}`,
      WHO_DECIDED,
      REGARDS.join("\n"),
      DEMONSTRATION,
    ].join("\n\n"),
  };
}
