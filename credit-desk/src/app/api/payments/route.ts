import { answer, answered } from "@/app/api/answer";
import { isFromReplay, parseDelivery } from "@/lib/delivery";
import { addPayment } from "@/lib/payments";

/** Far above a payment with 30 days of a busy card, which is about 40 KB. */
const MAX_BYTES = 1_000_000;

/** Takes one stopped payment from the daily replay job (docs/decisions/0026). It answers 201 for a
 * new one and 200 for one that is already known. */
export function POST(request: Request): Promise<Response> {
  return answered(async () => {
    let known;
    try {
      known = await isFromReplay(request.headers.get("authorization"));
    } catch (error) {
      console.error("payments:", error instanceof Error ? error.message : error);
      return answer({ detail: "The cluster's signing keys could not be read." }, 503);
    }
    if (!known) return answer({ detail: "Only the replay job may add payments." }, 401);

    const body = await readJson(request);
    const delivery = parseDelivery(body);
    if (!delivery) return answer({ detail: "This is not a stopped payment." }, 422);
    const added = await addPayment(delivery);
    return answer({ added }, added ? 201 : 200);
  });
}

/** The body, or undefined when it is too long or not JSON. */
async function readJson(request: Request): Promise<unknown> {
  if (!request.body) return undefined;
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of request.body as unknown as AsyncIterable<Uint8Array>) {
    size += part.byteLength;
    if (size > MAX_BYTES) return undefined;
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8"));
  } catch {
    return undefined;
  }
}
