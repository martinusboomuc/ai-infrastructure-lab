import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

import { chance, formatMoment, formatPaidAt } from "@/app/format";
import { findModelTerm, rewordDraft } from "@/lib/reasons";
import { FEATURES, kindOf } from "@/lib/words";

test.each(["credit", "fraud"] as const)("names every feature of the %s model", (area) => {
  const config = readFileSync(new URL(`../../mlops/configs/${area}.yaml`, import.meta.url), "utf8");
  const block = config.split(/^ {2}features:\n/m)[1]!.split(/^ {2}\w/m)[0]!;
  const known = [...block.matchAll(/^ {4}(\w+):/gm)].map(([, name]) => name);
  expect(known.length).toBeGreaterThan(10);
  expect(Object.keys(FEATURES[area]).toSorted()).toEqual(known.toSorted());
});

test("never says that a chance is 0% or 100%", () => {
  expect(chance(0.0001)).toEqual({ about: "under", number: "1%" });
  expect(chance(0.1721)).toEqual({ about: null, number: "17%" });
  expect(chance(0.9999)).toEqual({ about: "over", number: "99%" });
});

test("says when something happened", () => {
  const now = new Date("2026-12-26T12:00:00Z");
  expect(formatMoment(new Date("2026-12-26T05:19:00Z"), now)).toBe("today at 06:19");
  expect(formatMoment(new Date("2026-12-24T05:19:00Z"), now)).toBe("24 Dec 2026 at 06:19");
  expect(formatPaidAt("2020-07-01T23:05:08")).toBe("1 Jul 2020 at 23:05");
});

test("puts the draft of a payment in plain words", () => {
  const draft =
    "The transaction was flagged because the amount pushed the decision towards a flag, and the hour towards a pass.";
  expect(rewordDraft("fraud", draft)).toBe(
    "The payment was stopped because the amount pushed the decision towards fraud, and the hour towards a normal payment.",
  );
  expect(findModelTerm(rewordDraft("fraud", draft))).toBeNull();
});

test("names the kinds of purchase", () => {
  expect(kindOf("shopping_net")).toBe("Shopping, online");
  expect(kindOf("travel")).toBe("Travel");
});
