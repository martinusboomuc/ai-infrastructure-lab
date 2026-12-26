import { SignInError } from "@/lib/auth";
import { UpstreamError } from "@/lib/upstream";

export function answer(body: object, status: number): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Runs a route. An error that may be shown is answered with its message. */
export async function answered(route: () => Promise<Response>): Promise<Response> {
  try {
    return await route();
  } catch (error) {
    if (error instanceof SignInError) return answer({ detail: error.message }, error.status);
    if (error instanceof UpstreamError) return answer({ detail: error.message }, 502);
    throw error;
  }
}
