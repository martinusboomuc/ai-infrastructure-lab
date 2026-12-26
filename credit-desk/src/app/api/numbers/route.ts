import { answer, answered } from "@/app/api/answer";
import { signedIn } from "@/lib/auth";
import { numbersByStage } from "@/lib/odoo";

/** How many loan applications are in each stage, for the Decisions page in Nexus
 * (docs/decisions/0025). Numbers and dates only: never a name, an amount or a decision. Any role may
 * read them. */
export function GET(): Promise<Response> {
  return answered(async () => {
    await signedIn();
    return answer({ stages: await numbersByStage() }, 200);
  });
}
