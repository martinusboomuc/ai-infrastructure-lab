import { expect, it } from "vitest";
import { Losses } from "./context-loss";

it("draws again after a loss, and gives up when the next one comes at once", () => {
  const losses = new Losses();
  expect(losses.tryAgain(100)).toBe(true);
  expect(losses.tryAgain(60_000)).toBe(true);
  expect(losses.tryAgain(61_000)).toBe(false);
});
