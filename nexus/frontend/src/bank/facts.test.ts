import { expect, it } from "vitest";
import type { Bin } from "../api";
import { changeOf, factsOf, rangeName, rangesOf, strongestOf } from "./facts";
import { featuresOf } from "./words";

const reasons = { cases: 50, per_case: 5, counts: { amt: 36, CC_AMT_SUM_24H: 40 } };

it("puts the facts that weigh most first, and keeps the ones that were never a main reason", () => {
  const facts = factsOf("fraud", reasons, { amt: 0.01 });
  expect(facts.slice(0, 3).map(({ id, count }) => [id, count])).toEqual([
    ["CC_AMT_SUM_24H", 40],
    ["amt", 36],
    ["category", 0],
  ]);
  expect(facts).toHaveLength(Object.keys(featuresOf("fraud")).length);
  expect(facts[1]).toMatchObject({ name: "Amount", group: "The payment", psi: 0.01 });
  expect(facts[0].psi).toBeNull();
});

it("does not call a fact unimportant when no case was explained", () => {
  expect(factsOf("credit", null, {}).every(({ count, psi }) => count === null && psi === null)).toBe(true);
});

it("reads PSI with the limit of the drift check", () => {
  expect([null, 0, 0.099, 0.1, 0.2, 0.2001].map(changeOf)).toEqual([
    null,
    "No change",
    "No change",
    "A little",
    "A little",
    "Changed",
  ]);
});

const about = { share: 0.1, positive_rate: 0.08, effect: 0.1 };
const range = (from: number | null, to: number | null): Bin => ({ from, to, ...about });

it.each([
  ["EXT_SOURCE_3", range(null, 0.17612928), "Under 0.18"],
  ["EXT_SOURCE_3", range(0.77452546, null), "0.77 or more"],
  ["DAYS_BIRTH", range(-9411.5, null), "Under 26 years"],
  ["DAYS_BIRTH", range(-11411.5, -10450.5), "29 to 31 years"],
  ["DAYS_BIRTH", range(null, -23196.5), "64 years or more"],
  ["DAYS_EMPLOYED", range(-953.5, -564.5), "1.5 to 2.6 years"],
  ["AMT_CREDIT", range(159149.25, 281436.75), "159,000 to 281,000"],
  ["BUREAU_COUNT", range(null, 0.5), "0"],
  ["BUREAU_COUNT", range(0.5, 1.5), "1"],
  ["BUREAU_COUNT", range(4.5, 7.5), "5 to 7"],
  ["BUREAU_COUNT", range(10.5, null), "11 or more"],
  ["DAYS_EMPLOYED_IS_SENTINEL", range(0.5, null), "Not employed"],
  ["CREDIT_CARD_AMT_BALANCE_MEAN", { missing: true, ...about }, "No credit card"],
  ["EXT_SOURCE_1", { missing: true, ...about }, "Not given"],
  [
    "NAME_EDUCATION_TYPE",
    { values: ["Incomplete higher", "Secondary / secondary special"], ...about },
    "Incomplete higher, Secondary",
  ],
] as [string, Bin, string][])("writes a range of %s in words", (id, bin, words) => {
  expect(rangeName(id, bin)).toBe(words);
});

it("goes from low to high, with the missing ones last", () => {
  const bins: Bin[] = [range(null, -3650), range(-3650, null), { missing: true, ...about }];
  expect(rangesOf("DAYS_EMPLOYED", bins).map(({ name }) => name)).toEqual([
    "Under 10 years",
    "10 years or more",
    "Not employed",
  ]);
});

it("measures every bar against the strongest range of the model", () => {
  expect(strongestOf({ a: [{ ...range(null, 1), effect: -0.9 }], b: [range(null, 1)] })).toBe(0.9);
});
