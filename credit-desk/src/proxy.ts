import { type NextRequest, NextResponse } from "next/server";

import { personFrom, SignInError } from "@/lib/auth";

/** Refuses a request without a valid token. Sets a Content Security Policy with a nonce per
 * request, so only scripts Next.js rendered can run. */
export async function proxy(request: NextRequest) {
  try {
    await personFrom(request.headers.get("authorization"));
  } catch (error) {
    if (!(error instanceof SignInError)) throw error;
    return new NextResponse(error.message, { status: error.status });
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  // The development server needs eval and injects its own styles.
  const dev = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  // `/` on its own, because with a base path the pattern does not match it. The routes under `api`
  // are left out: the health check is for k3s, and the others check their token themselves.
  matcher: ["/", "/((?!api/|_next/static/|_next/image).*)"],
};
