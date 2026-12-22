/** The stages of the `Credit applications` team, in order. They are created by the credit_desk
 * Odoo module (infrastructure/homelab/k3s/odoo/credit_desk). */
export const STAGES = ["New", "Scored", "Decided", "Letter sent"] as const;

export type Stage = (typeof STAGES)[number];

export function isStage(value: unknown): value is Stage {
  return STAGES.includes(value as Stage);
}

export interface Application {
  id: number;
  applicantId: string;
  name: string;
  stage: Stage;
  receivedAt: string;
  decision: "flag" | "pass" | null;
  modelVersion: string | null;
  explanation: string | null;
  reviewer: string | null;
}

/** The id in a page address, or null when it is not a positive integer. */
export function parseId(value: string): number | null {
  return /^[1-9]\d{0,9}$/.test(value) ? Number(value) : null;
}
