// A browser may take the graphics context away, as a phone does with a page left in the background.
// The page then draws again from the start, unless that happens so often that it cannot be drawn.
const TOO_SOON_MS = 5_000;

export class Losses {
  private last = -Infinity;

  // Whether to draw again after this loss.
  tryAgain(now = performance.now()): boolean {
    const again = now - this.last > TOO_SOON_MS;
    this.last = now;
    return again;
  }
}

// Resolves when the page can be seen, since a hidden one may be refused a new context.
export function whenVisible(): Promise<void> {
  if (!document.hidden) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (document.hidden) return;
      document.removeEventListener("visibilitychange", check);
      resolve();
    };
    document.addEventListener("visibilitychange", check);
  });
}
