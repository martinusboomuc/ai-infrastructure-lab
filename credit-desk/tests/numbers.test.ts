import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { GET } from "@/app/api/numbers/route";
import { SignInError, signedIn } from "@/lib/auth";

vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  signedIn: vi.fn(),
}));

const fetchMock = vi.fn<typeof fetch>();
const lead = (stage: string, created: string) => ({
  id: 1,
  stage_id: [5, stage],
  create_date: created,
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("ODOO_URL", "http://odoo.test");
  vi.stubEnv("ODOO_API_KEY", "key-for-tests");
  vi.mocked(signedIn).mockResolvedValue({ name: "Ana Reis", title: "Credit analyst", areas: ["credit"] });
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("counts each stage, and says since when the oldest waits", async () => {
  fetchMock.mockResolvedValue(
    Response.json([
      lead("New", "2026-12-20 09:00:00"),
      lead("New", "2026-12-22 20:10:00"),
      lead("Letter sent", "2026-12-23 10:00:00"),
      lead("Won", "2026-12-24 10:00:00"),
    ]),
  );
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    stages: {
      New: { count: 2, oldest: "2026-12-20T09:00:00Z" },
      Scored: { count: 0, oldest: null },
      Decided: { count: 0, oldest: null },
      "Letter sent": { count: 1, oldest: "2026-12-23T10:00:00Z" },
    },
  });
});

test("asks the CRM for nothing that says whose application it is", async () => {
  fetchMock.mockResolvedValue(Response.json([]));
  await GET();
  const asked = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
  expect(asked.fields).toEqual(["stage_id", "create_date"]);
});

test("refuses before asking the CRM when nobody is signed in", async () => {
  vi.mocked(signedIn).mockRejectedValue(new SignInError(401, "Sign in first."));
  const response = await GET();
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ detail: "Sign in first." });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("says that the CRM did not answer", async () => {
  fetchMock.mockRejectedValue(new TypeError("fetch failed"));
  const response = await GET();
  expect(response.status).toBe(502);
  expect((await response.json()).detail).toContain("The CRM did not answer");
});
