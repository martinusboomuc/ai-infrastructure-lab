import type { Reasons } from "../api";
import { type Domain, WORDS } from "./words";

export interface Fact {
  id: string;
  name: string;
  group: string;
  // The explained cases it was a main reason in. Null when no case was explained.
  count: number | null;
  // Null when the drift check did not measure it.
  psi: number | null;
}

// Every fact a model looks at, the ones that weigh most first. Equal ones keep the order of words.ts.
export function factsOf(domain: Domain, reasons: Reasons | null, psi: Record<string, number>): Fact[] {
  return WORDS[domain].features
    .flatMap(({ title, names }) =>
      Object.entries(names).map(([id, name]) => ({
        id,
        name,
        group: title,
        count: reasons && (reasons.counts[id] ?? 0),
        psi: psi[id] ?? null,
      })),
    )
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
}

// The usual reading of PSI, with the limit the drift check uses (mlops, monitoring/drift.py).
export function changeOf(psi: number | null): "No change" | "A little" | "Changed" | null {
  if (psi === null) return null;
  return psi > 0.2 ? "Changed" : psi >= 0.1 ? "A little" : "No change";
}
