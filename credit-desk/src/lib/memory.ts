import "server-only";

import type { ModelDecision } from "@/lib/application";
import type { Explanation } from "@/lib/bankml";

/** A scored application waiting for its review. */
export interface Draft {
  explanationId: string;
  requestId: string;
  decision: ModelDecision;
  modelVersion: string;
  score: number;
  threshold: number;
  factors: Explanation["factors"];
  /** The text the analyst starts from. */
  reason: string;
  /** The review BankML has already stored, so trying again after a CRM error does not repeat it. */
  recordedReview?: string;
}

interface Memory {
  drafts: Map<number, Draft>;
  busy: Set<number>;
  /** Letters that went out while the CRM could not be updated. */
  sent: Set<number>;
  letterErrors: Map<number, string>;
}

/** Kept in the server's memory and not in the CRM, which gets a decision only after a person has
 * reviewed it (ADR-0018), and not in the browser, which could change it. A restart loses the
 * drafts, and the analyst scores again. This works for one replica only.
 *
 * On globalThis because Next.js can load this module once for pages and once for actions. */
const store = globalThis as typeof globalThis & { creditDeskMemory?: Memory };

export const memory: Memory = (store.creditDeskMemory ??= {
  drafts: new Map(),
  busy: new Set(),
  sent: new Set(),
  letterErrors: new Map(),
});
