import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";

import {
  retryLetterAction,
  reviewAction,
  scoreAction,
} from "@/app/applications/[id]/actions";
import { personFrom } from "@/lib/auth";
import { decide, rejectDraft, retryLetter, score } from "@/lib/workflow";

vi.mock("@/lib/workflow", () => ({
  decide: vi.fn(), rejectDraft: vi.fn(), retryLetter: vi.fn(), score: vi.fn(),
}));
vi.mock("next/cache", () => ({ refresh: vi.fn() }));
let authorization: string | null;
vi.mock("next/headers", () => ({ headers: async () => ({ get: () => authorization }) }));

const TENANT = "11111111-1111-1111-1111-111111111111";
const CLIENT = "22222222-2222-2222-2222-222222222222";
const ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;

let entra: CryptoKeyPair;
let other: CryptoKeyPair;

beforeAll(async () => {
  entra = await generateKeyPair("RS256");
  other = await generateKeyPair("RS256");
  // Entra ID's keys, with one made for the test.
  const jwk = { ...(await exportJWK(entra.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  vi.stubGlobal("fetch", async () => Response.json({ keys: [jwk] }));
});

beforeEach(() => {
  vi.stubEnv("SIGN_IN_CLIENT_ID", CLIENT);
  vi.stubEnv("SIGN_IN_TENANT_ID", TENANT);
  vi.clearAllMocks();
  authorization = null;
});

async function bearer(claims: Record<string, unknown> = {}, key = entra.privateKey, kid = "k1") {
  const now = Math.floor(Date.now() / 1000);
  const body = {
    iss: ISSUER, aud: CLIENT, iat: now, exp: now + 600, oid: "person-1",
    name: "Ana Reis", roles: ["analyst"], ...claims,
  };
  return `Bearer ${await new SignJWT(body).setProtectedHeader({ alg: "RS256", kid }).sign(key)}`;
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

test.each(["analyst", "administrator"])("an %s gets in", async (role) => {
  expect(await personFrom(await bearer({ roles: [role] }))).toEqual({ name: "Ana Reis" });
});

test.each([
  ["no token", async () => null],
  ["a password", async () => "Basic YTpi"],
  ["garbage", async () => "Bearer not.a.token"],
  ["another key", () => bearer({}, other.privateKey)],
  ["an unknown key", () => bearer({}, other.privateKey, "k2")],
  ["another application's token", () => bearer({ aud: "another" })],
  ["another directory's token", () => bearer({ iss: ISSUER.replaceAll("1", "3") })],
  ["an expired token", () => bearer({ exp: 1 })],
  ["a token that never expires", () => bearer({ exp: undefined })],
  ["an unsigned token", async () => {
    const [, body] = (await bearer()).slice(7).split(".");
    return `Bearer ${btoa('{"alg":"none"}').replace(/=+$/, "")}.${body}.`;
  }],
])("refuses %s", async (_name, header) => {
  await expect(personFrom(await header())).rejects.toMatchObject({ status: 401 });
});

test.each([[[]], [["owner"]], ["analyst"]])("refuses the roles %j", async (roles) => {
  await expect(personFrom(await bearer({ roles }))).rejects.toMatchObject({ status: 403 });
});

test("without its settings nobody gets in", async () => {
  vi.stubEnv("SIGN_IN_CLIENT_ID", "");
  await expect(personFrom(await bearer())).rejects.toMatchObject({ status: 503 });
});

test("the development token means nothing in production", async () => {
  vi.stubEnv("SIGN_IN_DEV_TOKEN", (await bearer()).slice(7));
  vi.stubEnv("NODE_ENV", "production");
  await expect(personFrom(null)).rejects.toMatchObject({ status: 401 });
});

test("no action runs without a sign-in", async () => {
  const state = { error: null };
  const fields = { id: "1", explanationId: "e", outcome: "granted", reason: "r", reviewer: "Ana" };
  for (const action of [scoreAction, reviewAction, retryLetterAction]) {
    expect(await action(state, form(fields))).toEqual({ error: "Sign in first." });
  }
  expect(await reviewAction(state, form({ ...fields, intent: "reject" }))).toEqual({
    error: "Sign in first.",
  });
  for (const step of [score, decide, rejectDraft, retryLetter]) expect(step).not.toHaveBeenCalled();
});

test("the reviewer is the person who signed in, whatever the form says", async () => {
  authorization = await bearer();
  const fields = { id: "1", explanationId: "e", outcome: "granted", reason: "r", reviewer: "Boss" };
  await reviewAction({ error: null }, form(fields));
  expect(decide).toHaveBeenCalledWith(1, expect.objectContaining({ reviewer: "Ana Reis" }));
  await reviewAction({ error: null }, form({ ...fields, intent: "reject" }));
  expect(rejectDraft).toHaveBeenCalledWith(1, { explanationId: "e", reviewer: "Ana Reis" });
});
