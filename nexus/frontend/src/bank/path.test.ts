import { expect, it } from "vitest";
import stages from "../../../../credit-desk/src/lib/application.ts?raw";
import catalog from "../../../backend/app/services.py?raw";
import payments from "../../../../credit-desk/src/lib/payments.ts?raw";
import type { PaymentNumbers, StageNumbers } from "../api";
import { BRANDS, SUBJECTS } from "../models/brands";
import { countAt, PATHS, paymentCountAt } from "./path";

const NOW = Date.parse("2026-12-26T12:00:00Z") / 1000;
const numbers = (count: Partial<Record<keyof StageNumbers, number>>): StageNumbers => {
  const of = (stage: keyof StageNumbers) => ({
    count: count[stage] ?? 0,
    oldest: count[stage] ? "2026-12-22T20:10:00Z" : null,
  });
  return { New: of("New"), Scored: of("Scored"), Decided: of("Decided"), "Letter sent": of("Letter sent") };
};

it("uses the stages of the Desk", () => {
  const [, list] = /STAGES = \[(.*?)\]/.exec(stages) ?? [];
  expect(list).toBe(Object.keys(numbers({})).map((name) => `"${name}"`).join(", "));
});

it("counts the decisions the Desk knows", () => {
  expect(payments).toContain('OUTCOMES = ["released", "blocked"]');
});

it("names services that are in the catalog and objects that can be drawn", () => {
  for (const { service, object } of Object.values(PATHS).flatMap(({ steps }) => steps)) {
    expect(service ?? object).toBeDefined();
    if (service) {
      expect(catalog).toContain(`"${service}"`);
      expect(BRANDS).toHaveProperty(service);
    }
    if (object) expect(SUBJECTS).toHaveProperty(object);
  }
});

it("says how many wait for each step", () => {
  const some = numbers({ New: 14, Scored: 1, "Letter sent": 5 });
  const said = PATHS.credit.steps.map((_, step) => {
    const count = countAt(step, some, NOW);
    return count && `${count.number} ${count.text}`;
  });
  expect(said).toEqual([
    "20 applications so far",
    "14 waiting for an analyst to open them and ask the model. The oldest arrived 22 Dec 20:10",
    null,
    "1 waiting for the analyst to decide. The oldest arrived 22 Dec 20:10",
    "5 letters sent",
  ]);
});

it("does not hide a decision whose letter was not sent", () => {
  expect(countAt(4, numbers({ Decided: 2, "Letter sent": 1 }), NOW)?.text).toBe(
    "letter sent, and 2 still to send",
  );
});

const saidOfPayments = (numbers: PaymentNumbers | null, stopped: number | null) =>
  PATHS.fraud.steps.map((_, step) => {
    const count = paymentCountAt(step, numbers, stopped, NOW);
    return count && `${count.number} ${count.text}`;
  });

it("says how many payments wait and what was decided", () => {
  const some = { waiting: 9, released: 2, blocked: 5, oldest: "2026-12-26T05:17:00Z" };
  expect(saidOfPayments(some, 1)).toEqual([
    null,
    "99 in 100 went through at once, in testing",
    expect.stringMatching(/^9 waiting for an analyst\. The oldest was stopped /),
    null,
    "7 decided: 2 released and 5 blocked",
  ]);
});

it("keeps what is known when the Desk or the model's numbers are missing", () => {
  expect(saidOfPayments(null, 1).filter(Boolean)).toHaveLength(1);
  const none = { waiting: 0, released: 0, blocked: 0, oldest: null };
  expect(saidOfPayments(none, null)).toEqual([null, null, "0 waiting for an analyst", null, "0 decided so far"]);
});
