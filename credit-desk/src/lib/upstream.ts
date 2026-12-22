import "server-only";

/** A service the Credit desk depends on failed. The message is written to be shown to the analyst:
 * it never holds a URL, a key or a response body. */
export class UpstreamError extends Error {
  override name = "UpstreamError";
}

/** The analyst asked for something that cannot be done as given. Also shown as it is. */
export class RefusedError extends Error {
  override name = "RefusedError";
}

export function setting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new UpstreamError(`The server is missing the setting ${name}.`);
  return value;
}
