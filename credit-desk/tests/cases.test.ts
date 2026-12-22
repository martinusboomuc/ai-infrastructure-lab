import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { clearCases, getCase } from "@/lib/cases";

const URL = "https://storage.test/examples.json?sig=secret-signature";
const request = { applicant_id: 100123, applicant: { AMT_CREDIT: 500000 } };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  clearCases();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("BANKML_EXAMPLES_URL_CREDIT", URL);
});

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("returns the request without the known outcome, and reads the file once", async () => {
  fetchMock.mockResolvedValue(Response.json({ examples: [{ id: "100123", outcome: 1, request }] }));
  expect(await getCase("100123")).toEqual(request);
  expect(await getCase("999")).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("does not repeat the signed URL in an error, and tries again afterwards", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError(`failed to fetch ${URL}`));
  const error = await getCase("100123").catch((caught: unknown) => caught);
  expect(error).toMatchObject({ name: "UpstreamError" });
  expect(String(error)).not.toContain("secret-signature");

  fetchMock.mockResolvedValue(Response.json({ examples: [{ id: "100123", outcome: 0, request }] }));
  expect(await getCase("100123")).toEqual(request);
});
