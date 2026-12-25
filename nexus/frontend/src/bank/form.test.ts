import { expect, it } from "vitest";
import { type Fields, fieldsOf, FORMS, NOT_EMPLOYED, withEdits } from "./form";
import type { Domain } from "./words";

const LOAN: Fields = {
  applicant_id: 1,
  applicant: {
    CODE_GENDER: "F",
    DAYS_BIRTH: -19639,
    DAYS_EMPLOYED: NOT_EMPLOYED,
    AMT_CREDIT: 584766,
    AMT_ANNUITY: null,
    EXT_SOURCE_1: null,
  },
  bureau: [{}, {}, {}],
  previous_application: [{}],
};
const PAYMENT: Fields = {
  transaction_id: "a",
  transaction: {
    trans_date_trans_time: "2020-07-01T00:00:08",
    category: "gas_transport",
    amt: 53.44,
    lat: 41.0646,
    long: -87.5917,
    merch_lat: 41.422802,
    merch_long: -87.410629,
  },
  history: [],
};

const shown = (domain: Domain, request: Fields, name: string) =>
  fieldsOf(domain)
    .find((field) => field.name === name)
    ?.read(request[FORMS[domain].part] as Fields);

it("sends a case nobody changed exactly as it was recorded", () => {
  expect(withEdits("credit", LOAN, {})).toEqual(LOAN);
  expect(withEdits("fraud", PAYMENT, {})).toEqual(PAYMENT);
});

it("shows days as years, and reads a changed one back the same", () => {
  expect(shown("credit", LOAN, "Age")).toBe("53");
  expect(shown("credit", LOAN, "In current job")).toBe("");
  const changed = withEdits("credit", LOAN, { Age: "30", "In current job": "4" });
  expect(shown("credit", changed, "Age")).toBe("30");
  expect(shown("credit", changed, "In current job")).toBe("4");
  expect(LOAN.applicant).toHaveProperty("DAYS_BIRTH", -19639);
});

it("sends an emptied job as not employed, and an emptied payment as not given", () => {
  const changed = withEdits("credit", LOAN, { "In current job": "", "Regular payment": "" });
  expect(changed.applicant).toMatchObject({ DAYS_EMPLOYED: NOT_EMPLOYED, AMT_ANNUITY: null });
});

it("moves the shop to the distance asked for, and keeps where it was otherwise", () => {
  expect(shown("fraud", PAYMENT, "Distance from home")).toBe("43");
  const far = withEdits("fraud", PAYMENT, { "Distance from home": "400" });
  expect(Number(shown("fraud", far, "Distance from home"))).toBeGreaterThan(395);
  expect(Number(shown("fraud", far, "Distance from home"))).toBeLessThan(405);
  const home = { ...(PAYMENT.transaction as Fields), merch_lat: 41.0646, merch_long: -87.5917 };
  const moved = withEdits("fraud", { ...PAYMENT, transaction: home }, { "Distance from home": "10" });
  expect(shown("fraud", moved, "Distance from home")).toBe("10");
});

it("says in words what goes with the case", () => {
  expect(FORMS.credit.history(LOAN)).toBe(
    "3 loans at other lenders and 1 earlier application go with the case as recorded.",
  );
  expect(FORMS.fraud.history(PAYMENT)).toMatch(/^No earlier payments of this card/);
});
