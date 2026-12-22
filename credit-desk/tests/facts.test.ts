import { expect, test } from "vitest";

import { parseId } from "@/lib/application";
import { describeCase } from "@/lib/facts";

function facts(applicant: Record<string, unknown>, history = {}) {
  const groups = describeCase({ applicant_id: 1, applicant, ...history });
  return Object.fromEntries(groups.flatMap((g) => g.facts.map((f) => [f.label, f.value])));
}

test("turns the model's fields into what an analyst reads", () => {
  const shown = facts(
    { DAYS_BIRTH: -15100, DAYS_EMPLOYED: -400, AMT_CREDIT: 512064.5, EXT_SOURCE_2: 0.6123 },
    { bureau: [{}, {}] },
  );
  expect(shown).toMatchObject({
    Age: "41 years",
    "In current job": "1 year",
    "Credit amount": "512,065",
    "External score 2": "0.61",
    "External score 1": "Not given",
    "Loans at other lenders": "2",
    "Earlier applications here": "0",
  });
});

test("reads the dataset's marker as not employed, not as a thousand years", () => {
  expect(facts({ DAYS_EMPLOYED: 365243 })["In current job"]).toBe("Not employed");
});

test("never shows gender", () => {
  expect(JSON.stringify(describeCase({ applicant_id: 1, applicant: { CODE_GENDER: "F" } }))).not.toMatch(
    /gender|"F"/i,
  );
});

test.each(["0", "-1", "1.5", "1 or 1=1", "abc", "", "99999999999"])("refuses the id %j", (id) => {
  expect(parseId(id)).toBeNull();
});

test("accepts a positive id", () => {
  expect(parseId("12")).toBe(12);
});
