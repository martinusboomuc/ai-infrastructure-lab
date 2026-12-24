import { expect, it } from "vitest";
import type { Service } from "./api";
import { stateOf } from "./places";

const group = (...statuses: Service["status"][]) =>
  statuses.map((status) => ({ status }) as Service);

it("says what was measured, and what was not", () => {
  expect(stateOf(group("up"))).toBe("Running");
  expect(stateOf(group("up", "up"))).toBe("All 2 running");
  expect(stateOf(group("up", "down"))).toBe("1 running, 1 not answering");
  expect(stateOf(group("up", "unknown", "unknown"))).toBe("1 running, 2 not measured");
  expect(stateOf(group("unknown"))).toBe("1 not measured");
});
