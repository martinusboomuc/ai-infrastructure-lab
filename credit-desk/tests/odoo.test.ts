import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { countByStage, getApplication, listApplications, parseApplication } from "@/lib/odoo";

const record = {
  id: 7,
  partner_id: [12, "Anna de Vries"],
  stage_id: [5, "New"],
  create_date: "2026-12-22 20:10:00",
  credit_applicant_id: "100123",
  credit_decision: false,
  credit_model_version: false,
  credit_explanation: false,
  credit_reviewer: false,
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("ODOO_URL", "http://odoo.test/");
  vi.stubEnv("ODOO_API_KEY", "key-for-tests");
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("reads Odoo's false as an empty field and its dates as UTC", () => {
  expect(parseApplication(record)).toEqual({
    id: 7,
    applicantId: "100123",
    name: "Anna de Vries",
    contactId: 12,
    stage: "New",
    receivedAt: "2026-12-22T20:10:00Z",
    decision: null,
    outcome: null,
    requestId: null,
    modelVersion: null,
    explanation: null,
    reviewer: null,
  });
});

test("skips a record in a stage the Credit desk does not know", () => {
  expect(parseApplication({ ...record, stage_id: [4, "Won"] })).toBeNull();
});

test("asks only for the credit team, with the key in the header", async () => {
  fetchMock.mockResolvedValue(Response.json([record]));
  const applications = await listApplications();
  expect(applications).toHaveLength(1);
  expect(countByStage(applications)).toEqual({ New: 1, Scored: 0, Decided: 0, "Letter sent": 0 });

  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("http://odoo.test/json/2/crm.lead/search_read");
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer key-for-tests");
  const body = JSON.parse(String(init?.body));
  expect(body.domain).toContainEqual(["team_id.name", "=", "Credit applications"]);
  expect(body.fields).not.toContain("email_from");
});

test("an application of another team is not found", async () => {
  fetchMock.mockResolvedValue(Response.json([]));
  expect(await getApplication(1)).toBeNull();
  const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
  expect(body.domain).toContainEqual(["team_id.name", "=", "Credit applications"]);
  expect(body.domain).toContainEqual(["id", "=", 1]);
});

test.each([
  ["an expired key", () => Promise.resolve(new Response("{}", { status: 401 })), /expired/],
  ["an Odoo error", () => Promise.resolve(new Response("trace", { status: 500 })), /HTTP 500/],
  ["no answer", () => Promise.reject(new TypeError("connect http://odoo.test")), /did not answer/],
  ["a page instead of JSON", () => Promise.resolve(new Response("<html>")), /could not be read/],
])("reports %s without internal details", async (_name, answer, message) => {
  fetchMock.mockImplementation(answer);
  const error = await listApplications().catch((caught: unknown) => caught);
  expect(error).toMatchObject({ name: "UpstreamError", message: expect.stringMatching(message) });
  expect(String(error)).not.toMatch(/key-for-tests|odoo\.test|trace/);
});

test("names a missing setting", async () => {
  vi.stubEnv("ODOO_API_KEY", "");
  await expect(listApplications()).rejects.toThrow(/ODOO_API_KEY/);
  expect(fetchMock).not.toHaveBeenCalled();
});
