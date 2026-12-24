import { expect, it } from "vitest";
import { parseRoute } from "./route";

it("reads the page from the address, and opens the globe for anything else", () => {
  expect(parseRoute("")).toBe("globe");
  expect(parseRoute("#/")).toBe("globe");
  expect(parseRoute("#/services")).toBe("services");
  expect(parseRoute("#/nothing")).toBe("globe");
});
