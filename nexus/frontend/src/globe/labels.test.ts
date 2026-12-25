import { expect, it } from "vitest";
import { clearOf } from "./labels";

const mac = { x: 200, y: 300, width: 95, height: 26 };

it("puts a second device at the same place under the first", () => {
  expect(clearOf([mac], { ...mac, width: 74 })).toBe(330);
});

it("leaves a label where it is when nothing is in its way", () => {
  expect(clearOf([mac], { ...mac, y: 340 })).toBe(340);
  expect(clearOf([mac], { ...mac, x: 296 })).toBe(300);
});
