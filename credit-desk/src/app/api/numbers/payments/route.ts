import { answer, answered } from "@/app/api/answer";
import { signedIn } from "@/lib/auth";
import { paymentNumbers } from "@/lib/payments";

/** How many stopped payments wait, and how many were released and blocked. A route of its own, so
 * that one of the two numbers is there when the other's source is down. */
export function GET(): Promise<Response> {
  return answered(async () => {
    await signedIn();
    const { counts, oldest } = await paymentNumbers();
    return answer({ payments: { ...counts, oldest } }, 200);
  });
}
