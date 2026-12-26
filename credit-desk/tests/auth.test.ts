import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";

import { estimateAction, retryLetterAction, reviewAction } from "@/app/credit/[id]/actions";
import { draftAction, reviewAction as reviewPaymentAction } from "@/app/fraud/[id]/actions";
import { personFrom } from "@/lib/auth";
import { decidePayment, draftReasons, rejectPaymentDraft } from "@/lib/fraud";
import { decide, estimate, rejectDraft, retryLetter } from "@/lib/workflow";

vi.mock("@/lib/workflow", () => ({
  creditKey: String, decide: vi.fn(), rejectDraft: vi.fn(), retryLetter: vi.fn(),
  estimate: vi.fn(async () => {}),
}));
vi.mock("@/lib/fraud", () => ({
  fraudKey: String, decidePayment: vi.fn(), rejectPaymentDraft: vi.fn(),
  draftReasons: vi.fn(async () => {}),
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

test.each([
  ["administrator", "Administrator", ["credit", "fraud"]],
  ["analyst", "Credit analyst", ["credit"]],
  ["fraud-analyst", "Fraud analyst", ["fraud"]],
])("the role %s opens its own areas", async (role, title, areas) => {
  expect(await personFrom(await bearer({ roles: [role] }))).toEqual({
    name: "Ana Reis", title, areas,
  });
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

test.each([[[]], [["owner"]], [["toString"]], ["analyst"]])("refuses the roles %j", async (roles) => {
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

const creditActions = [estimateAction, reviewAction, retryLetterAction];
const creditSteps = [estimate, decide, rejectDraft, retryLetter];
const fraudActions = [draftAction, reviewPaymentAction];
const fraudSteps = [draftReasons, decidePayment, rejectPaymentDraft];
const fields = { id: "1", explanationId: "e", outcome: "granted", reason: "r", reviewer: "Boss" };

test.each([
  ["nobody", null, [...creditActions, ...fraudActions], "Sign in first."],
  ["a fraud analyst", "fraud-analyst", creditActions, "Your role does not open loan applications."],
  ["a credit analyst", "analyst", fraudActions, "Your role does not open card payments."],
])("no action of another area runs for %s", async (_name, role, actions, error) => {
  authorization = role && (await bearer({ roles: [role] }));
  for (const action of actions) {
    for (const intent of ["decide", "reject"]) {
      expect(await action({ error: null }, form({ ...fields, intent }))).toEqual({ error });
    }
  }
  for (const step of [...creditSteps, ...fraudSteps]) expect(step).not.toHaveBeenCalled();
});

test("the reviewer is the person who signed in, whatever the form says", async () => {
  authorization = await bearer({ roles: ["administrator"] });
  const [state, reviewer] = [{ error: null }, "Ana Reis"];
  await reviewAction(state, form(fields));
  expect(decide).toHaveBeenCalledWith(1, expect.objectContaining({ reviewer }));
  await reviewAction(state, form({ ...fields, intent: "reject" }));
  expect(rejectDraft).toHaveBeenCalledWith(1, { explanationId: "e", reviewer });
  await reviewPaymentAction(state, form(fields));
  expect(decidePayment).toHaveBeenCalledWith("1", expect.objectContaining({ reviewer }));
  await reviewPaymentAction(state, form({ ...fields, intent: "reject" }));
  expect(rejectPaymentDraft).toHaveBeenCalledWith("1", { explanationId: "e", reviewer });
});
