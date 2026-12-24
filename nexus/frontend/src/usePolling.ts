import { useEffect, useState } from "react";

// Calls `fetcher` now and then again `intervalMs` after each answer, keeping the last good result
// on screen when a later poll fails, so one dropped request does not blank a view that was
// working. Asks nothing while the tab is in the background or `enabled` is false, and asks at once
// when it comes back.
export function usePolling<T>(fetcher: () => Promise<T>, intervalMs: number, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let asking = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      if (asking || document.hidden) return;
      asking = true;
      clearTimeout(timer);
      try {
        const result = await fetcher();
        if (!cancelled) {
          setData(result);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
      asking = false;
      if (!cancelled) timer = setTimeout(poll, intervalMs);
    }

    poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [fetcher, intervalMs, enabled]);

  return { data, error };
}
