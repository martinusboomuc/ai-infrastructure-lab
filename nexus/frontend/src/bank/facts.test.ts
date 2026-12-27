import { expect, it } from "vitest";
import { changeOf, factsOf } from "./facts";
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
