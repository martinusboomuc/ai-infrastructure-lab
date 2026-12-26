import "server-only";

import { RefusedError, SHOWN } from "@/lib/upstream";

/** A long step that runs while the page waits for it. */
export interface Attempt {
  startedAt: number;
  /** Why it failed, or null while it runs. */
  error: string | null;
}

interface Work {
  busy: Set<string>;
  attempts: Map<string, Attempt>;
}

/** What is running right now. In the server's memory, so the app has one replica. A restart loses
 * nothing but the step that was running, and the person starts it again.
 *
 * On globalThis because Next.js can load this module once for pages and once for actions. */
const store = globalThis as typeof globalThis & { deskWork?: Work };

export const work: Work = (store.deskWork ??= { busy: new Set(), attempts: new Map() });

/** Runs one step on a case at a time, so a double click cannot send two letters. */
export async function exclusive(key: string, step: () => Promise<void>): Promise<void> {
  if (work.busy.has(key)) throw new RefusedError("Another step on this case is still running.");
  work.busy.add(key);
  try {
    await step();
  } finally {
    work.busy.delete(key);
  }
}

/** Starts a step that can take minutes and returns at once. The page shows the attempt until it
 * is gone or has failed. */
export function inBackground(key: string, step: () => Promise<void>): void {
  if (work.attempts.get(key)?.error === null) return;
  const startedAt = Date.now();
  work.attempts.set(key, { startedAt, error: null });
  void step().then(
    () => work.attempts.delete(key),
    (error: unknown) => {
      const shown = SHOWN.some((kind) => error instanceof kind);
      if (!shown) console.error(error);
      work.attempts.set(key, {
        startedAt,
        error: shown ? (error as Error).message : "Something failed in the desk. Its log has the error.",
      });
    },
  );
}
