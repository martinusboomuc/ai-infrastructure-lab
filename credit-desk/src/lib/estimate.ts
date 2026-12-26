/** What a model said about one case. */
export interface Estimate {
  requestId: string;
  modelVersion: string;
  /** The chance it gives, from 0 to 1. */
  score: number;
  threshold: number;
  decision: ModelDecision;
  /** What moved the estimate most, strongest first. Above zero raises the risk. */
  reasons: { feature: string; weight: number }[];
}

/** A flag asks for a person. It is not a refusal. */
export type ModelDecision = "flag" | "pass";

/** The reasons as the language model drafted them. */
export interface Draft {
  explanationId: string;
  /** The text the analyst starts from. */
  text: string;
}
