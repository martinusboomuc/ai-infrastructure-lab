import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { GET } from "@/app/api/numbers/payments/route";
import { POST } from "@/app/api/payments/route";
import { signedIn, SignInError } from "@/lib/auth";
import { decidePayment, draftReasons, rejectPaymentDraft } from "@/lib/fraud";
import { getPayment, listPayments } from "@/lib/payments";
import { earlierPurchases, kmFromHome } from "@/lib/spending";

import { breakDatabase, empty } from "./database";

vi.mock("@/lib/db", () => import("./database"));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  signedIn: vi.fn(),
}));

const ISSUER = "https://cluster.test/oidc";
const JOB = "system:serviceaccount:bankml:replay-fraud";
let cluster: CryptoKeyPair;
let other: CryptoKeyPair;
let jwk: object;
let reviews: { outcome: string; reviewer: string; note: string }[];
let broken: Set<string>;

beforeAll(async () => {
  cluster = await generateKeyPair("RS256");
  other = await generateKeyPair("RS256");
  jwk = { ...(await exportJWK(cluster.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});

beforeEach(async () => {
  await empty();
  reviews = [];
  broken = new Set();
  vi.stubEnv("K3S_ISSUER", ISSUER);
  vi.stubEnv("BANKML_API_URL", "http://bankml.test");
  vi.stubEnv("BANKML_API_KEY", "bankml-key");
  vi.mocked(signedIn).mockResolvedValue({ name: "Rui", title: "Fraud analyst", areas: ["fraud"] });
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const { pathname } = new URL(url);
    if (broken.has(pathname)) return new Response("internal trace", { status: 500 });
    if (pathname.endsWith("/jwks")) return Response.json({ keys: [jwk] });
    if (pathname === "/health") return Response.json({});
    if (pathname === "/explain/fraud") {
      const summary = "The amount pushed the decision towards a flag.";
      return Response.json({ explanation_id: "explanation-1", summary });
    }
    if (pathname === "/explanations/fraud/explanation-1/review") {
      reviews.push(JSON.parse(String(init.body)));
      return Response.json({});
    }
    throw new Error(`unexpected call to ${pathname}`);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function token(claims: Record<string, unknown> = {}, key = cluster.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: ISSUER, aud: ["credit-desk"], iat: now, exp: now + 600, sub: JOB, ...claims };
  return new SignJWT(body).setProtectedHeader({ alg: "RS256", kid: "k1" }).sign(key);
}

const paid = (time: string, amt: number, category = "home") => ({
  trans_date_trans_time: time, category, amt, merch_lat: 41.0, merch_long: -87.0,
});

const delivery = () => ({
  request: {
    transaction_id: "f8ae01",
    card_id: "4587657402165341815",
    transaction: { ...paid("2020-07-01T23:05:08", 1024.33, "shopping_net"), lat: 41.5, long: -87.0 },
    history: [paid("2020-06-20T10:00:00", 12.5), paid("2020-07-01T22:05:08", 80.4, "shopping_net")],
  } as Record<string, any>,
  answer: {
    request_id: "request-1", model_version: "3", score: 0.97, threshold: 0.31, decision: "flag",
    reason_codes: [{ feature: "amt", shap_value: 2.1 }],
  } as Record<string, any>,
});

async function deliver(body: unknown = delivery(), bearer?: string) {
  const headers = { Authorization: `Bearer ${bearer ?? (await token())}` };
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return POST(new Request("http://desk.test/desk/api/payments", { method: "POST", headers, body: text }));
}

test("a stopped payment enters the queue once", async () => {
  expect((await deliver()).status).toBe(201);
  expect((await deliver()).status).toBe(200);
  const queue = await listPayments("waiting");
  expect(queue).toHaveLength(1);
  expect(queue[0]).toMatchObject({
    id: "f8ae01", amount: 1024.33, category: "shopping_net", cardEnding: "1815", score: 0.97,
  });
  expect(queue[0]!.spending).toHaveLength(120);
  expect(queue[0]!.spending.at(-1)).toBe(80);
  expect((await getPayment("f8ae01"))!.request.card_id).toBe("4587657402165341815");
});

test.each([
  ["no token", async () => ""],
  ["garbage", async () => "not.a.token"],
  ["another job's token", () => token({ sub: "system:serviceaccount:bankml:replay" })],
  ["a token for the Kubernetes API", () => token({ aud: ["https://kubernetes.default.svc"] })],
  ["another cluster's token", () => token({ iss: "https://elsewhere.test" })],
  ["an expired token", () => token({ exp: 1 })],
  ["a token signed by somebody else", () => token({}, other.privateKey)],
])("refuses %s", async (_name, made) => {
  expect((await deliver(delivery(), await made())).status).toBe(401);
  expect(await listPayments("waiting")).toEqual([]);
});

test("an unreadable signing key is not the job's fault", async () => {
  // Another address, because the keys of the first one are kept.
  vi.stubEnv("K3S_ISSUER", "https://down.test/oidc");
  broken.add("/oidc/openid/v1/jwks");
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  const response = await deliver(delivery(), await token({ iss: "https://down.test/oidc" }));
  expect(response.status).toBe(503);
});

test.each([
  ["something that is not JSON", () => "{"],
  ["a list", () => []],
  ["a payment the model let through", () => ({ ...delivery(), answer: { ...delivery().answer, decision: "pass" } })],
  ["a payment without an answer", () => ({ request: delivery().request })],
  ["a card number that is not text", () => ({ ...delivery(), request: { ...delivery().request, card_id: 4587657402165 } })],
  ["an id with a path in it", () => ({ ...delivery(), request: { ...delivery().request, transaction_id: "../x" } })],
  ["a history with a bad entry", () => ({ ...delivery(), request: { ...delivery().request, history: [{}] } })],
  ["a delivery that is too long", () => JSON.stringify({ ...delivery(), padding: "a".repeat(1_000_001) })],
])("refuses %s", async (_name, body) => {
  expect((await deliver(body())).status).toBe(422);
  expect(await listPayments("waiting")).toEqual([]);
});

test("what really happened to the payment is never stored", async () => {
  const sent = delivery();
  await deliver({
    ...sent, outcome: 1,
    request: { ...sent.request, is_fraud: 1, transaction: { ...sent.request.transaction, is_fraud: 1 } },
  });
  expect(JSON.stringify(await getPayment("f8ae01"))).not.toMatch(/is_fraud|"outcome":1/);
});

const review = (changes = {}) => ({
  explanationId: "explanation-1", reviewer: "Rui", outcome: "blocked",
  reason: "The amount is far above what this card usually spends.", ...changes,
});

async function drafted() {
  await deliver();
  await draftReasons("f8ae01");
}

test("a payment goes from the queue to a recorded decision", async () => {
  await drafted();
  expect((await getPayment("f8ae01"))!.draft!.text).toBe(
    "The amount pushed the decision towards fraud.",
  );
  await decidePayment("f8ae01", review());
  expect(reviews).toEqual([
    { outcome: "approved", reviewer: "Rui", note: "Payment blocked. Text edited by the reviewer." },
  ]);
  expect(await getPayment("f8ae01")).toMatchObject({
    outcome: "blocked", reviewer: "Rui", reasons: review().reason, decidedAt: expect.any(Date),
  });
  expect(await listPayments("waiting")).toEqual([]);
  expect(await listPayments("blocked")).toHaveLength(1);
  await expect(decidePayment("f8ae01", review())).rejects.toThrow(/already blocked/);
  // The payment comes round again after 30 days.
  expect((await deliver()).status).toBe(200);
  expect(await listPayments("waiting")).toEqual([]);
});

test("without a recorded review the payment keeps waiting", async () => {
  await drafted();
  broken.add("/explanations/fraud/explanation-1/review");
  await expect(decidePayment("f8ae01", review())).rejects.toThrow(/HTTP 500/);
  expect((await getPayment("f8ae01"))!.outcome).toBeNull();
});

test("releasing a payment needs the analyst's own reasons", async () => {
  await drafted();
  const reason = (await getPayment("f8ae01"))!.draft!.text;
  await expect(
    decidePayment("f8ae01", review({ outcome: "released", reason })),
  ).rejects.toThrow(/differently/);
  await decidePayment("f8ae01", review({ outcome: "released", reason: "The holder confirmed it." }));
  expect((await getPayment("f8ae01"))!.outcome).toBe("released");
});

test.each([
  ["no outcome", { outcome: "" }, /release or block/],
  ["an outcome of the other area", { outcome: "granted" }, /release or block/],
  ["the model's words", { reason: "This was flagged." }, /model's word/],
  ["another draft", { explanationId: "other" }, /no longer the current/],
])("refuses a decision with %s", async (_name, changes, message) => {
  await drafted();
  await expect(decidePayment("f8ae01", review(changes))).rejects.toThrow(message);
  expect(reviews).toEqual([]);
});

test("two clicks at once give one decision", async () => {
  await drafted();
  const both = [decidePayment("f8ae01", review()), decidePayment("f8ae01", review())];
  const results = await Promise.allSettled(both);
  expect(results.map((r) => r.status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(reviews).toHaveLength(1);
});

test("rejecting the draft leaves the payment waiting", async () => {
  await drafted();
  await rejectPaymentDraft("f8ae01", { explanationId: "explanation-1", reviewer: "Rui" });
  expect(reviews).toMatchObject([{ outcome: "rejected" }]);
  expect(await getPayment("f8ae01")).toMatchObject({ draft: null, outcome: null });
});

test("Nexus gets numbers and no payment", async () => {
  await deliver();
  const body = await (await GET()).json();
  expect(body).toEqual({
    payments: { waiting: 1, released: 0, blocked: 0, oldest: expect.stringMatching(/^\d{4}-/) },
  });
});

test("the numbers need a sign-in, and say when the database is down", async () => {
  breakDatabase();
  expect((await GET()).status).toBe(502);
  vi.mocked(signedIn).mockRejectedValue(new SignInError(401, "Sign in first."));
  expect((await GET()).status).toBe(401);
});

test("measures the card's payments from the stopped one", () => {
  const { request } = delivery();
  const [first, last] = earlierPurchases(request as Parameters<typeof earlierPurchases>[0]);
  expect(last).toMatchObject({ hoursBefore: 1, amount: 80.4 });
  expect(first!.hoursBefore).toBeCloseTo(277.09, 1);
  // Half a degree of latitude.
  expect(kmFromHome(request as Parameters<typeof kmFromHome>[0])).toBeCloseTo(55.6, 0);
});
