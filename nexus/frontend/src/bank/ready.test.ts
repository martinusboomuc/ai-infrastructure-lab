import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { untilReady } from "./ready";

const answers = (...ready: boolean[]) => {
  const fetched = vi.fn(async () => Response.json({ ready: ready.length > 1 ? ready.shift() : ready[0] }));
  vi.stubGlobal("fetch", fetched);
  return fetched;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("asks until the model answers, once for everyone who waits", async () => {
  const fetched = answers(false, false, true);
  const both = Promise.all([untilReady(), untilReady()]);
  await vi.runAllTimersAsync();
  await both;
  expect(fetched).toHaveBeenCalledTimes(3);
});

it("gives up after five minutes, and can be asked again", async () => {
  answers(false);
  const refused = expect(untilReady()).rejects.toThrow("five minutes");
  await vi.runAllTimersAsync();
  await refused;
  answers(true);
  await untilReady();
});

it("says at once when Nexus itself refuses", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ detail: "not configured" }, { status: 503 }));
  await expect(untilReady()).rejects.toThrow("not configured");
});
