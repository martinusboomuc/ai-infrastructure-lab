import "server-only";

/** A service the Credit desk depends on failed. The message is written to be shown to the analyst:
 * it never holds a URL, a key or a response body. */
export class UpstreamError extends Error {
  override name = "UpstreamError";
}

export function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new UpstreamError(`The server is missing the setting ${name}.`);
  return value;
}
