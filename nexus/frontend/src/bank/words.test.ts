import { expect, it } from "vitest";
import credit from "../../../../mlops/configs/credit.yaml?raw";
import fraud from "../../../../mlops/configs/fraud.yaml?raw";
import { DOMAINS, featuresOf, type Group, monthsOf, outOf100, percent, WORDS } from "./words";

const CONFIG = { credit, fraud };

it.each(DOMAINS)("names every feature of the %s model, and no other", (domain) => {
  const [, block] = CONFIG[domain].split(/^ {2}features:\n/m);
  const known = [...block.split(/^ {2}\w/m)[0].matchAll(/^ {4}(\w+):/gm)].map(([, name]) => name);
  expect(known.length).toBeGreaterThan(10);
  expect(Object.keys(featuresOf(domain)).sort()).toEqual(known.sort());
});

it.each(DOMAINS)("has the dates the %s data was split at", (domain) => {
  for (const group of ["train", "validation", "test"] as Group[]) {
    const found = new RegExp(`^  ${group}:\\n +from: "(.+)"\\n +to: "(.+)"`, "m").exec(CONFIG[domain]);
    expect(WORDS[domain].data.windows[group]).toEqual(found?.slice(1));
  }
});

it("writes chances and dates the way a person says them", () => {
  expect(percent(0.00001)).toBe("Under 0.1%");
  expect(percent(0.00878)).toBe("0.9%");
  expect(percent(0.1721)).toBe("17%");
  expect(outOf100(0.776)).toBe("78");
  expect(outOf100(0.99898)).toBe("99.9");
  expect(outOf100(0.99999)).toBe("99.9");
  expect(monthsOf(["2016-01-01", "2017-06-30"])).toBe("January 2016 to June 2017");
  expect(monthsOf(["2020-03-14", "2020-06-30"])).toBe("March to June 2020");
});
