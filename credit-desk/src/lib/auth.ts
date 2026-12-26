import "server-only";

import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import { headers } from "next/headers";

import { tokenIsBad } from "@/lib/token";

export type Area = "credit" | "fraud";

/** What each role opens (docs/decisions/0026). Deciding credit gives no reason to read somebody's
 * card payments, and the other way round. */
const ROLES: Record<string, { title: string; areas: Area[] }> = {
  administrator: { title: "Administrator", areas: ["credit", "fraud"] },
  analyst: { title: "Credit analyst", areas: ["credit"] },
  "fraud-analyst": { title: "Fraud analyst", areas: ["fraud"] },
};
const AREAS: Area[] = ["credit", "fraud"];
export const AREA_CASES: Record<Area, string> = {
  credit: "loan applications",
  fraud: "card payments",
};
const MAX_NAME = 100;

export interface Person {
  name: string;
  /** The role in words, for the page. */
  title: string;
  areas: Area[];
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
    if (tokenIsBad(error)) {
      throw new SignInError(401, "Your session has ended. Reload the page to sign in again.");
    }
    throw new SignInError(503, "Microsoft's signing keys could not be read. Try again in a minute.");
  }

  const given: unknown[] = Array.isArray(claims.roles) ? claims.roles : [];
  const roles = Object.keys(ROLES).filter((role) => given.includes(role));
  if (roles.length === 0) throw new SignInError(403, "This account has no role in the lab.");
  const name = typeof claims.name === "string" ? claims.name.trim() : "";
  return {
    name: (name || String(claims.oid)).slice(0, MAX_NAME),
    title: roles.map((role) => ROLES[role]!.title).join(", "),
    areas: AREAS.filter((area) => roles.some((role) => ROLES[role]!.areas.includes(area))),
  };
}

/** The person behind the current request, whatever their role. */
export async function signedIn(): Promise<Person> {
  return personFrom((await headers()).get("authorization"));
}

/** The person behind the current request, if their role opens this area. Every page and every
 * action asks, so none depends on proxy.ts or on what a page offered. */
export async function signedInFor(area: Area): Promise<Person> {
  const person = await signedIn();
  if (!person.areas.includes(area)) {
    throw new SignInError(403, `Your role does not open ${AREA_CASES[area]}.`);
  }
  return person;
}
