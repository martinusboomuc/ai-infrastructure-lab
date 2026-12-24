import { describe, expect, it } from "vitest";
import { frame, isNarrow, OUTSIDE, outsideSpot, radiusOnScreen, type View } from "./framing";
import { onGlobe } from "./geo";
import { OUTSIDE_SERVICES } from "./outside";
import { HOMELAB } from "./places";
import { isNight, subsolarPoint } from "./sun";

describe("the sun", () => {
  it("is over the tropics at the solstices and the equator at the equinox", () => {
    expect(subsolarPoint(new Date("2026-06-21T12:00Z"))[0]).toBeCloseTo(23.4, 0);
    expect(subsolarPoint(new Date("2026-12-21T12:00Z"))[0]).toBeCloseTo(-23.4, 0);
    expect(Math.abs(subsolarPoint(new Date("2026-03-20T12:00Z"))[0])).toBeLessThan(1);
  });

  it("is over Greenwich around noon UTC and moves west", () => {
    expect(Math.abs(subsolarPoint(new Date("2026-04-15T12:00Z"))[1])).toBeLessThan(1);
    expect(subsolarPoint(new Date("2026-04-15T18:00Z"))[1]).toBeCloseTo(-90, 0);
  });

  it("sets on the homelab in the evening", () => {
    // Faro, 24 December: sunrise 07:44 and sunset 17:19 UTC.
    expect(isNight(HOMELAB, new Date("2026-12-24T07:00Z"))).toBe(true);
    expect(isNight(HOMELAB, new Date("2026-12-24T12:00Z"))).toBe(false);
    expect(isNight(HOMELAB, new Date("2026-12-24T16:45Z"))).toBe(false);
    expect(isNight(HOMELAB, new Date("2026-12-24T18:15Z"))).toBe(true);
  });
});

describe("a place on the globe", () => {
  it("lands where the texture puts it", () => {
    const point = onGlobe([0, 0]);
    expect([point.x, point.y, point.z].map((n) => Math.abs(Math.round(n)))).toEqual([1, 0, 0]);
    expect(onGlobe([90, 40]).y).toBeCloseTo(1);
    expect(onGlobe([0, 90]).z).toBeCloseTo(-1);
  });
});

const rest: View = {
  narrow: false,
  zoom: 0,
  dragLongitude: 0,
  dragLatitude: 0,
  intro: 1,
  dive: 0,
  divePlace: HOMELAB,
};

describe("the camera", () => {
  it("comes down over the chosen place, in the middle of the page", () => {
    const view = frame({ ...rest, dive: 1, dragLongitude: 30 });
    expect(view.latitude).toBeCloseTo(HOMELAB[0]);
    expect(view.longitude).toBeCloseTo(HOMELAB[1]);
    expect(view.distance).toBeCloseTo(0.13);
    expect([view.shiftX, view.shiftY]).toEqual([0, 0]);
  });

  it("never goes over a pole, however far the globe is dragged", () => {
    expect(frame({ ...rest, dragLatitude: 500 }).latitude).toBe(80);
    expect(frame({ ...rest, dragLatitude: -500 }).latitude).toBe(-80);
  });
});

describe("the outside services", () => {
  const pages: [string, number, number][] = [
    ["laptop", 1440, 900],
    ["large screen", 2560, 1440],
    ["tablet", 1024, 768],
    ["phone", 390, 844],
    ["phone on its side", 844, 390],
    ["small phone", 360, 640],
    ["small phone on its side", 640, 360],
    ["small window", 1100, 520],
  ];

  it("each have a logo on the arc", () => {
    expect(OUTSIDE_SERVICES.map((service) => service.id).sort()).toEqual([...OUTSIDE].sort());
  });

  it.each(pages)("stand at one distance from the globe, inside a %s", (_, width, height) => {
    const { distance, shiftX, shiftY } = frame({ ...rest, narrow: isNarrow(width, height) });
    const gaps = OUTSIDE.map((id) => {
      const [x, y] = outsideSpot(id, width, height);
      expect(x).toBeGreaterThan(40);
      expect(x).toBeLessThan(width - 40);
      expect(y).toBeGreaterThan(40);
      expect(y).toBeLessThan(height - 40);
      const centre = [width * (0.5 + shiftX), height * (0.5 + shiftY)];
      return Math.hypot(x - centre[0], y - centre[1]) - radiusOnScreen(distance, height);
    });
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 3);
  });
});
