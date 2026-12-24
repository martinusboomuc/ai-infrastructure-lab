import { expect, it } from "vitest";
import { hrefTo, parseRoute } from "./route";

it("reads the page from the address, and opens the globe for anything else", () => {
  expect(parseRoute("").page).toBe("globe");
  expect(parseRoute("#/").page).toBe("globe");
  expect(parseRoute("#/services")).toEqual({ page: "services", machine: null });
  expect(parseRoute("#/nothing").page).toBe("globe");
});

it("opens one machine under the homelab, and only there", () => {
  expect(parseRoute(hrefTo("homelab", "k8s-01"))).toEqual({ page: "homelab", machine: "k8s-01" });
  expect(parseRoute("#/homelab").machine).toBeNull();
  expect(parseRoute("#/services/k8s-01").machine).toBeNull();
});
