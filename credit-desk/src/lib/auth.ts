import "server-only";

import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import { headers } from "next/headers";

/** Either role reads the applications and decides them (docs/decisions/0022). */
const ROLES = ["administrator", "analyst"];
const MAX_NAME = 100;

export interface Person {
  name: string;
}

/** Shown as it is, like the errors in upstream.ts. */
export class SignInError extends Error {
  override name = "SignInError";
  constructor(
    readonly status: 401 | 403 | 503,
    message: string,
  ) {
    super(message);
  }
}

let keys: { tenant: string; get: JWTVerifyGetKey } | undefined;

/** Entra ID's public signing keys. They are fetched on first use and kept. */
function signingKeys(tenant: string): JWTVerifyGetKey {
  if (keys?.tenant !== tenant) {
    const url = `https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`;
    keys = { tenant, get: createRemoteJWKSet(new URL(url)) };
  }
  return keys.get;
}

/** The person a token names. The gateway in front of the app sends the token with every request,
 * and the app verifies it again: signature, audience, issuer, expiry and role. */
export async function personFrom(authorization: string | null): Promise<Person> {
  let header = authorization;
  // `next dev` has no gateway in front of it. The token is a real one and is verified all the same.
  if (process.env.NODE_ENV === "development" && !header && process.env.SIGN_IN_DEV_TOKEN) {
    header = `Bearer ${process.env.SIGN_IN_DEV_TOKEN}`;
  }
  const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
  if (!token) throw new SignInError(401, "Sign in first.");

  const client = process.env.SIGN_IN_CLIENT_ID;
  const tenant = process.env.SIGN_IN_TENANT_ID;
  if (!client || !tenant) throw new SignInError(503, "Sign-in is not configured on the server.");

  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, signingKeys(tenant), {
      algorithms: ["RS256"],
      audience: client,
      issuer: `https://login.microsoftonline.com/${tenant}/v2.0`,
      requiredClaims: ["exp", "iat", "oid"],
      clockTolerance: 60,
    }));
  } catch (error) {
    const tokenIsBad =
      error instanceof errors.JWTClaimValidationFailed ||
      error instanceof errors.JWTExpired ||
      error instanceof errors.JWTInvalid ||
      error instanceof errors.JWSInvalid ||
      error instanceof errors.JWSSignatureVerificationFailed ||
      error instanceof errors.JOSEAlgNotAllowed ||
      error instanceof errors.JOSENotSupported ||
      error instanceof errors.JWKSNoMatchingKey;
    if (tokenIsBad) {
      throw new SignInError(401, "Your session has ended. Reload the page to sign in again.");
    }
    throw new SignInError(503, "Microsoft's signing keys could not be read. Try again in a minute.");
  }

  const roles = Array.isArray(claims.roles) ? claims.roles : [];
  if (!roles.some((role) => ROLES.includes(role))) {
    throw new SignInError(403, "This account has no role in the lab.");
  }
  const name = typeof claims.name === "string" ? claims.name.trim() : "";
  return { name: (name || String(claims.oid)).slice(0, MAX_NAME) };
}

/** The person behind the current request. Every page and every action asks, so none depends on
 * proxy.ts having run. */
export async function signedIn(): Promise<Person> {
  return personFrom((await headers()).get("authorization"));
}
