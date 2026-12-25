import { expect, it } from "vitest";
import { hrefTo, parseRoute, titleOf } from "./route";

it("reads the page from the address, and opens the globe for anything else", () => {
  expect(parseRoute("").page).toBe("globe");
  expect(parseRoute("#/").page).toBe("globe");
  expect(parseRoute("#/services")).toMatchObject({ page: "services", machine: null, inside: null });
  expect(parseRoute("#/nothing").page).toBe("globe");
});

it("opens one machine under the homelab, and only there", () => {
  expect(parseRoute(hrefTo("homelab", "k8s-01"))).toMatchObject({
    page: "homelab",
    machine: "k8s-01",
    inside: null,
  });
  expect(parseRoute("#/homelab").machine).toBeNull();
  expect(parseRoute("#/services/k8s-01").machine).toBeNull();
});

it("opens a look inside a service, and the machine for one it does not know", () => {
  expect(parseRoute(hrefTo("homelab", "docker-01", "docker")).inside).toBe("docker");
  expect(parseRoute("#/homelab/docker-01/other")).toMatchObject({
    page: "homelab",
    machine: "docker-01",
    inside: null,
  });
});

it("opens loans, unless the address names card payments", () => {
  expect(parseRoute("#/models").domain).toBe("credit");
  expect(parseRoute(hrefTo("models", "fraud")).domain).toBe("fraud");
  expect(parseRoute("#/models/other").domain).toBe("credit");
  expect(parseRoute(hrefTo("decisions", "fraud")).domain).toBe("fraud");
});

it("names each page for the browser's tab", () => {
  const title = (hash: string) => titleOf(parseRoute(hash));
  expect(title("#/")).toBe("Nexus");
  expect(title("#/services")).toBe("Services | Nexus");
  expect(title("#/models/fraud")).toBe("Fraud detection | Nexus");
  expect(title("#/decisions/fraud")).toBe("Card payments | Nexus");
  expect(title("#/homelab/k8s-01")).toBe("k8s-01 | Nexus");
  expect(title("#/homelab/docker-01/postgres")).toBe("PostgreSQL on docker-01 | Nexus");
});
