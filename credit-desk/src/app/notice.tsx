import { UpstreamError } from "@/lib/upstream";

/** Shows a failure of Odoo or Azure in place of the content. Any other error is a bug and goes to
 * error.tsx. */
export function UpstreamNotice({ error }: { error: unknown }) {
  if (!(error instanceof UpstreamError)) throw error;
  return (
    <p role="alert" className="notice">
      {error.message}
    </p>
  );
}
