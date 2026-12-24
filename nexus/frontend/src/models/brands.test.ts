import { expect, it } from "vitest";
import catalog from "../../../backend/app/services.py?raw";
import { OUTSIDE } from "../globe/framing";
import { BRANDS } from "./brands";

// The catalog is the backend's, so a service added there without a model here fails the build.
const services = [...catalog.matchAll(/^ {8}Service\(\n {12}"(.+)",\n {12}".+",\n {12}"(.+)",/gm)];

it("has a model for every service in the catalog, and no others", () => {
  expect(services).toHaveLength(25);
  expect(Object.keys(BRANDS).sort()).toEqual(services.map(([, id]) => id).sort());
});

it("has a place on the globe's arc for every service run by others", () => {
  const outside = services.filter(([, , place]) => place === "outside").map(([, id]) => id);
  expect(outside.sort()).toEqual([...OUTSIDE].sort());
});
