import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { clearCases } from "@/lib/cases";
import { creditWork } from "@/lib/drafts";
import { sendLetter } from "@/lib/mail";
import { UpstreamError } from "@/lib/upstream";
import { decide, estimate, rejectDraft, retryLetter } from "@/lib/workflow";

import { breakDatabase, empty } from "./database";

vi.mock("@/lib/db", () => import("./database"));
vi.mock("@/lib/mail", () => ({ sendLetter: vi.fn() }));
const send = vi.mocked(sendLetter);

/** A CRM and a BankML API in memory. `log` holds the calls that change something, in order. */
let lead: Record<string, unknown>;
let log: string[];
let broken: Set<string>;
let modelDecision: "flag" | "pass";
let requests: { path: string; headers: Headers; body: any }[];

const STAGE_IDS: Record<string, number> = { New: 5, Scored: 6, Decided: 7, "Letter sent": 8 };

function answer(path: string, body: any): unknown {
  switch (path) {
    case "/health":
      return {};
    case "/examples":
      return { examples: [{ id: "100123", outcome: 1, request: { applicant_id: 100123, applicant: {} } }] };
    case "/predict/credit":
      return {
        request_id: "request-1", model_version: "7", score: 0.61, threshold: 0.5,
        decision: modelDecision, reason_codes: [{ feature: "AMT_CREDIT", shap_value: 0.4 }],
      };
    case "/explain/credit":
      return {
        explanation_id: "explanation-1",
        summary: "The amount of credit requested pushed the decision towards a flag.",
        factors: [{ feature: "AMT_CREDIT", direction: "towards_flag", explanation: "It weighed." }],
      };
    case "/explanations/credit/explanation-1/review":
      log.push(`review ${body.outcome}`);
      return {};
    case "/json/2/crm.lead/search_read":
      return [lead];
    case "/json/2/crm.stage/search_read":
      return [{ id: STAGE_IDS[body.domain[0][2]] }];
    case "/json/2/res.partner/search_read":
      return [{ id: 12, email: "someone+credit-1@example.com" }];
    case "/json/2/crm.lead/write": {
      const { stage_id, ...fields } = body.vals;
      const stage = Object.keys(STAGE_IDS).find((name) => STAGE_IDS[name] === stage_id)!;
      lead = { ...lead, ...fields, stage_id: [stage_id, stage] };
      log.push(`crm ${stage}`);
      return true;
    }
    default:
      throw new Error(`unexpected call to ${path}`);
  }
}

beforeEach(async () => {
  lead = {
    id: 1, partner_id: [12, "Anna de Vries"], stage_id: [5, "New"],
    create_date: "2026-12-22 20:10:00", credit_applicant_id: "100123",
  };
  log = [];
  broken = new Set();
  requests = [];
  modelDecision = "flag";
  clearCases();
  await empty();
  send.mockReset().mockImplementation(async () => {
    log.push("letter");
  });
  vi.stubEnv("ODOO_URL", "http://odoo.test");
  vi.stubEnv("ODOO_API_KEY", "odoo-key");
  vi.stubEnv("BANKML_API_URL", "http://bankml.test");
  vi.stubEnv("BANKML_API_KEY", "bankml-key");
  vi.stubEnv("BANKML_EXAMPLES_URL_CREDIT", "http://storage.test/examples");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : null;
    requests.push({ path, headers: new Headers(init.headers), body });
    if (broken.has(path)) return new Response("internal trace", { status: 500 });
    return Response.json(answer(path, body));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const REASON = "The amount you asked for is high for your situation.";
const review = (changes = {}) => ({
  explanationId: "explanation-1", reviewer: "Ana", outcome: "declined", reason: REASON, ...changes,
});

test("an application goes from New to Letter sent, in the agreed order", async () => {
  await estimate(1);
  expect(log).toEqual(["crm Scored"]);
  expect(lead.credit_decision).toBeUndefined();

  await decide(1, review());
  expect(log).toEqual(["crm Scored", "review approved", "crm Decided", "letter", "crm Letter sent"]);
  expect(lead).toMatchObject({
    credit_request_id: "request-1", credit_decision: "flag", credit_outcome: "declined",
    credit_model_version: "7", credit_explanation: REASON, credit_reviewer: "Ana",
  });
  const [to, letter] = send.mock.calls[0]!;
  expect(to).toBe("someone+credit-1@example.com");
  expect(letter.text).toContain("We cannot offer you the credit");
  expect(letter.text).toContain(REASON);
});

test("BankML requests are marked as test traffic, and only it gets its key", async () => {
  await estimate(1);
  const bankml = requests.filter((r) => /^\/(predict|explain)/.test(r.path));
  expect(bankml).toHaveLength(2);
  for (const { headers } of bankml) {
    expect(headers.get("x-traffic-source")).toBe("test");
    expect(headers.get("authorization")).toBe("Bearer bankml-key");
  }
  const explained = bankml[1]!.body;
  expect(explained).not.toHaveProperty("score");
});

test("without a recorded review, the CRM gets no decision and no letter goes out", async () => {
  await estimate(1);
  broken.add("/explanations/credit/explanation-1/review");
  await expect(decide(1, review())).rejects.toThrow(/HTTP 500/);
  expect(log).toEqual(["crm Scored"]);
  expect(send).not.toHaveBeenCalled();
});

test("after a CRM error, trying again does not record the review twice", async () => {
  await estimate(1);
  broken.add("/json/2/crm.lead/write");
  await expect(decide(1, review())).rejects.toThrow(/CRM/);
  expect(send).not.toHaveBeenCalled();
  broken.clear();
  await decide(1, review());
  expect(log.filter((entry) => entry === "review approved")).toHaveLength(1);
  expect(log.at(-1)).toBe("crm Letter sent");
});

test("a letter that fails leaves the application in Decided, and can be sent again", async () => {
  await estimate(1);
  send.mockRejectedValueOnce(new UpstreamError("Azure refused to send the letter (HTTP 403)."));
  await decide(1, review());
  expect(lead.stage_id).toEqual([7, "Decided"]);
  expect((await creditWork(1)).letterError).toMatch(/HTTP 403/);

  await retryLetter(1);
  expect(lead.stage_id).toEqual([8, "Letter sent"]);
  expect(await creditWork(1)).toMatchObject({ letterError: null, letterSentAt: expect.any(Date) });
});

test("a letter already sent is not sent again when only the CRM update failed", async () => {
  await estimate(1);
  send.mockImplementationOnce(async () => {
    broken.add("/json/2/crm.lead/write");
  });
  await decide(1, review());
  expect((await creditWork(1)).letterError).toMatch(/was sent/);
  broken.clear();
  await retryLetter(1);
  expect(send).toHaveBeenCalledTimes(1);
  expect(lead.stage_id).toEqual([8, "Letter sent"]);
});

test("two clicks at once give one decision and one letter", async () => {
  await estimate(1);
  const results = await Promise.allSettled([decide(1, review()), decide(1, review())]);
  expect(results.map((r) => r.status).toSorted()).toEqual(["fulfilled", "rejected"]);
  expect(send).toHaveBeenCalledTimes(1);
});

test("rejecting the draft records it and leaves the application in Scored", async () => {
  await estimate(1);
  await rejectDraft(1, { explanationId: "explanation-1", reviewer: "Ana" });
  expect(log).toEqual(["crm Scored", "review rejected"]);
  expect(await creditWork(1)).toMatchObject({ draft: null, estimate: { score: 0.61 } });
  expect(send).not.toHaveBeenCalled();
});

test("after a rejected draft only the reasons are asked for again", async () => {
  await estimate(1);
  await rejectDraft(1, { explanationId: "explanation-1", reviewer: "Ana" });
  await estimate(1);
  const asked = requests.map(({ path }) => path);
  expect(asked.filter((path) => path === "/predict/credit")).toHaveLength(1);
  expect(asked.filter((path) => path === "/explain/credit")).toHaveLength(2);
  expect((await creditWork(1)).draft).not.toBeNull();
});

test("after a CRM error the model is not asked again", async () => {
  broken.add("/json/2/crm.lead/write");
  await expect(estimate(1)).rejects.toThrow(/CRM/);
  broken.clear();
  await estimate(1);
  const asked = requests.filter(({ path }) => /^\/(predict|explain)/.test(path));
  expect(asked).toHaveLength(2);
  expect(log).toEqual(["crm Scored"]);
});

test("waits for a sleeping API before it sends the case", async () => {
  vi.useFakeTimers();
  try {
    broken.add("/health");
    const waiting = estimate(1);
    await vi.advanceTimersByTimeAsync(152_000);
    expect(requests.some(({ path }) => path === "/predict/credit")).toBe(false);
    broken.clear();
    await vi.advanceTimersByTimeAsync(3_000);
    await waiting;
    expect(log).toEqual(["crm Scored"]);
  } finally {
    vi.useRealTimers();
  }
});

test("gives up after five minutes, and leaves the application in New", async () => {
  vi.useFakeTimers();
  try {
    broken.add("/health");
    const waiting = expect(estimate(1)).rejects.toThrow(/did not start in five minutes/);
    await vi.advanceTimersByTimeAsync(310_000);
    await waiting;
    expect(log).toEqual([]);
    expect(await creditWork(1)).toMatchObject({ estimate: null, draft: null });
  } finally {
    vi.useRealTimers();
  }
});

test("without the desk's database nothing is estimated or decided", async () => {
  await estimate(1);
  breakDatabase();
  await expect(decide(1, review())).rejects.toThrow(/own database/);
  expect(log).toEqual(["crm Scored"]);
  expect(send).not.toHaveBeenCalled();
});

test("the database never holds the applicant's name", async () => {
  await estimate(1);
  await decide(1, review());
  expect(JSON.stringify(await creditWork(1))).not.toContain("Anna");
});

test.each([
  ["no outcome", { outcome: "" }, /grant or decline/],
  ["an invented outcome", { outcome: "maybe" }, /grant or decline/],
  ["no reasons", { reason: " \n" }, /reasons/],
  ["reasons that are too long", { reason: "a".repeat(2001) }, /reasons/],
  ["the word flag", { reason: "This was flagged." }, /“flagged” is the model's word/],
  ["a pass decision", { reason: "All of it resulted in a pass decision." }, /“pass” is/],
  ["the decision to pass", { reason: "The decision to pass the application." }, /“pass” is/],
  ["a normalised score", { reason: "A normalised credit score helped." }, /“normalised” is/],
  ["another draft", { explanationId: "other" }, /no longer the current/],
])("refuses a decision with %s", async (_name, changes, message) => {
  await estimate(1);
  await expect(decide(1, review(changes))).rejects.toThrow(message);
  expect(log).toEqual(["crm Scored"]);
});

test("a decision against the model needs the analyst's own reasons", async () => {
  await estimate(1);
  const reason = (await creditWork(1)).draft!.text;
  await expect(decide(1, review({ outcome: "granted", reason }))).rejects.toThrow(/differently/);
  await decide(1, review({ outcome: "granted", reason: "Your savings cover the loan." }));
  expect(lead).toMatchObject({ credit_decision: "flag", credit_outcome: "granted" });
});

test("a decided application cannot be scored or decided again", async () => {
  await estimate(1);
  await decide(1, review());
  await expect(estimate(1)).rejects.toThrow(/already in Letter sent/);
  await expect(retryLetter(1)).rejects.toThrow(/already in Letter sent/);
  expect(send).toHaveBeenCalledTimes(1);
});
