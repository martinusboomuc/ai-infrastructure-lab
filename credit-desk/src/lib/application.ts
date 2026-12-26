import type { ModelDecision } from "@/lib/estimate";

/** The stages of the `Credit applications` team, in order. They are created by the credit_desk
 * Odoo module (infrastructure/homelab/k3s/odoo/credit_desk). */
export const STAGES = ["New", "Scored", "Decided", "Letter sent"] as const;

export type Stage = (typeof STAGES)[number];

export function isStage(value: unknown): value is Stage {
  return STAGES.includes(value as Stage);
}

export type Outcome = "granted" | "declined";

export function isOutcome(value: unknown): value is Outcome {
  return value === "granted" || value === "declined";
}

export interface Application {
  id: number;
  applicantId: string;
  name: string;
  contactId: number | null;
  stage: Stage;
  receivedAt: string;
  /** What the model said. A flag refers the case to a person; it is not a refusal. */
  decision: ModelDecision | null;
  /** What the analyst decided. The letter carries this one. */
  outcome: Outcome | null;
  requestId: string | null;
  modelVersion: string | null;
  explanation: string | null;
  reviewer: string | null;
}

/** The id in a page address, or null when it is not a positive integer. */
export function parseId(value: string): number | null {
  return /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;
}
