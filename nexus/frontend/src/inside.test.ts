import { expect, it } from "vitest";
import { since, when } from "./inside";

const at = (iso: string) => Date.parse(iso) / 1000;

it("says how long something has been running", () => {
  const now = at("2026-12-25T12:00:00Z");
  expect(since(now - 60, now)).toBe("1 minute");
  expect(since(now - 20 * 3600, now)).toBe("20 hours");
  expect(since(now - 47 * 3600, now)).toBe("47 hours");
  expect(since(now - 95 * 3600, now)).toBe("3 days");
  // The server's clock can be a little ahead of this one.
  expect(since(now + 5, now)).toBe("less than a minute");
});

it("names the day by the clock in Faro", () => {
  const now = at("2026-12-25T12:00:00Z");
  expect(when(at("2026-12-25T05:15:00Z"), now)).toBe("today 05:15");
  expect(when(at("2026-12-26T05:00:00Z"), now)).toBe("tomorrow 05:00");
  expect(when(at("2026-12-24T07:30:00Z"), now)).toBe("yesterday 07:30");
  expect(when(at("2026-12-22T07:30:00Z"), now)).toBe("22 Dec 07:30");
  // In summer Faro is an hour ahead of UTC.
  expect(when(at("2026-07-01T04:00:00Z"), at("2026-07-01T12:00:00Z"))).toBe("today 05:00");
});
