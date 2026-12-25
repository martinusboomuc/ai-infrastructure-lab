import { fetchReady } from "../api";

const LIMIT_MS = 300_000;
const PAUSE_MS = 1_000;

let waiting: Promise<void> | null = null;

async function wait(): Promise<void> {
  const started = Date.now();
  while (!(await fetchReady())) {
    if (Date.now() - started > LIMIT_MS) throw new Error("the model did not start in five minutes");
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
}

// Wakes the BankML API, which sleeps when nobody uses it, and resolves when it answers. Everyone
// who waits shares one wait. How long it takes depends on how fast Azure pulls the image, so a
// case is only sent after this and never waits on a start that may outlast it.
export function untilReady(): Promise<void> {
  waiting ??= wait().finally(() => {
    waiting = null;
  });
  return waiting;
}
