import { SignInError, signedIn } from "@/lib/auth";
import { numbersByStage } from "@/lib/odoo";
import { UpstreamError } from "@/lib/upstream";

/** How many applications are in each stage, for the Decisions page in Nexus (docs/decisions/0025).
 * Numbers and dates only: never a name, an amount or a decision. */
export async function GET() {
  try {
    await signedIn();
    return answer({ stages: await numbersByStage() }, 200);
  } catch (error) {
    if (error instanceof SignInError) return answer({ detail: error.message }, error.status);
    if (error instanceof UpstreamError) return answer({ detail: error.message }, 502);
    throw error;
  }
}

function answer(body: object, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}
