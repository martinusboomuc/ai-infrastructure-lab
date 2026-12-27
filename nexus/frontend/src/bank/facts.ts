import type { Bin, Reasons } from "../api";
import { choiceName } from "./form";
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

const YEAR = 365.25;
const round = (value: number, options: Intl.NumberFormatOptions) =>
  new Intl.NumberFormat("en-GB", options).format(value);

// Days counted back from the application, so the lower end of the range is the longer time.
const years = (days: number) => {
  const count = -days / YEAR;
  return round(count, { maximumFractionDigits: count < 10 ? 1 : 0 });
};
const money = (value: number) => round(value, { maximumSignificantDigits: 3 });
const score = (value: number) => value.toFixed(2);
const decimal = (value: number) => value.toFixed(1);

// How the ends of a range are written. A feature that is not here counts something.
const UNITS: Record<string, (value: number) => string> = {
  DAYS_BIRTH: years,
  DAYS_EMPLOYED: years,
  AMT_INCOME_TOTAL: money,
  AMT_CREDIT: money,
  AMT_ANNUITY: money,
  EXT_SOURCE_1: score,
  EXT_SOURCE_2: score,
  EXT_SOURCE_3: score,
  BUREAU_AMT_CREDIT_SUM_MEAN: money,
  PREV_APP_AMT_CREDIT_MEAN: money,
  POS_CASH_CNT_INSTALMENT_MEAN: decimal,
  INSTALLMENTS_AMT_PAYMENT_SUM: money,
  CREDIT_CARD_AMT_BALANCE_MEAN: money,
};
const BACKWARDS = ["DAYS_BIRTH", "DAYS_EMPLOYED"];

const MISSING: Record<string, string> = {
  DAYS_EMPLOYED: "Not employed",
  BUREAU_AMT_CREDIT_SUM_MEAN: "No loans elsewhere",
  PREV_APP_AMT_CREDIT_MEAN: "No earlier applications",
  POS_CASH_CNT_INSTALMENT_MEAN: "No such loans",
  CREDIT_CARD_AMT_BALANCE_MEAN: "No credit card",
};

// "27 to 31 years", "Under 0.18", "2 to 3": a range the way a person says it.
export function rangeName(id: string, bin: Bin): string {
  if ("missing" in bin) return MISSING[id] ?? "Not given";
  if ("values" in bin) return bin.values.map(choiceName).join(", ");
  const { from, to } = bin;
  if (id === "DAYS_EMPLOYED_IS_SENTINEL") return from === null ? "Employed" : "Not employed";
  const unit = UNITS[id];
  if (!unit) {
    // Whole numbers, cut halfway between two of them.
    const first = from === null ? 0 : Math.ceil(from);
    if (to === null) return `${first} or more`;
    const last = Math.floor(to);
    return first === last ? String(first) : `${first} to ${last}`;
  }
  const [low, high] = BACKWARDS.includes(id) ? [to, from] : [from, to];
  const after = BACKWARDS.includes(id) ? " years" : "";
  if (low === null) return `Under ${unit(high as number)}${after}`;
  if (high === null) return `${unit(low)}${after} or more`;
  return `${unit(low)} to ${unit(high)}${after}`;
}

// The ranges of a fact from low to high, the missing ones last.
export function rangesOf(id: string, bins: Bin[]): (Bin & { name: string })[] {
  const missing = bins.filter((bin) => "missing" in bin);
  const known = bins.filter((bin) => !("missing" in bin));
  if (BACKWARDS.includes(id)) known.reverse();
  return [...known, ...missing].map((bin) => ({ ...bin, name: rangeName(id, bin) }));
}

// The largest effect of any range, so the bars of two facts can be compared.
export const strongestOf = (bins: Record<string, Bin[]>) =>
  Math.max(...Object.values(bins).flatMap((all) => all.map(({ effect }) => Math.abs(effect))));
