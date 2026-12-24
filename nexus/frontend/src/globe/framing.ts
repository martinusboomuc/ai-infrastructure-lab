import type { Coordinates } from "./sun";
import { clamp, mix } from "./motion";

// Where the camera stands: over which point, how far above the surface (in Earth radii), and how
// far the globe's centre is moved from the screen's, as a fraction of its width and height.
export interface Framing {
  latitude: number;
  longitude: number;
  distance: number;
  shiftX: number;
  shiftY: number;
}

export const FIELD_OF_VIEW = 30;
export const ZOOM_MIN = -0.4;
export const ZOOM_MAX = 1.7;

const WIDE = {
  far: { latitude: 11, longitude: -2, distance: 1.45, shiftX: 0.19, shiftY: 0.6 },
  near: { latitude: 44.5, longitude: -1, distance: 0.86, shiftX: 0.12, shiftY: 0.02 },
};
// On a phone or a tablet the globe is centred and lower, under the title.
const NARROW = {
  far: { latitude: 16, longitude: -3, distance: 2.1, shiftX: 0, shiftY: 0.5 },
  near: { latitude: 44.5, longitude: -2, distance: 1.1, shiftX: 0, shiftY: 0.04 },
};
// The same condition as the media query in globe.css.
export const isNarrow = (width: number, height: number) => width < 1150 || width / height < 1.1;

export interface View {
  narrow: boolean;
  // 0 is the whole globe, 1 the region that holds the lab.
  zoom: number;
  // Degrees the person has dragged the globe.
  dragLongitude: number;
  dragLatitude: number;
  // 0 before the opening movement, 1 after it.
  intro: number;
  // 1 when the camera has come down to `divePlace`.
  dive: number;
  divePlace: Coordinates;
}

const mixLog = (a: number, b: number, t: number) => Math.exp(mix(Math.log(a), Math.log(b), t));

export function frame(view: View): Framing {
  const { far, near } = view.narrow ? NARROW : WIDE;
  const k = clamp(view.zoom, 0, 1);
  const away = 1 - view.intro;
  const { dive, divePlace } = view;

  const latitude = clamp(mix(far.latitude, near.latitude, k) + view.dragLatitude, -80, 80);
  const longitude =
    mix(far.longitude, near.longitude, k) - 70 * away + view.dragLongitude;
  const distance = mixLog(far.distance, near.distance, view.zoom) + 1.9 * away;
  return {
    latitude: mix(latitude, divePlace[0], dive),
    longitude: mix(longitude, divePlace[1], dive),
    distance: mixLog(distance, 0.13, dive),
    shiftX: mix(far.shiftX, near.shiftX, k) * (1 - dive),
    shiftY: mix(far.shiftY, near.shiftY, k) * (1 - dive),
  };
}

// The radius of the globe on screen, for a globe `distance` above whose surface the camera stands.
export function radiusOnScreen(distance: number, height: number): number {
  const focal = height / 2 / Math.tan((FIELD_OF_VIEW / 2) * (Math.PI / 180));
  return focal * Math.tan(Math.asin(1 / (1 + distance)));
}

// The services other companies run stand on one arc over the horizon, all at the same distance
// from the globe. The angles are in degrees from straight up. On a narrow page they come from its
// width instead, spread evenly; one much wider than tall, such as a phone on its side, has room only
// beside the globe.
const ARC: Record<string, number> = { discord: -72.5, github: -32, cloudflare: -16, tailscale: 0 };
const ARC_SHORT: Record<string, number> = { discord: -68, github: -40, cloudflare: 40, tailscale: 68 };
export const OUTSIDE = Object.keys(ARC);

export function outsideSpot(id: string, width: number, height: number): [x: number, y: number] {
  const narrow = isNarrow(width, height);
  const { far } = narrow ? NARROW : WIDE;
  const radius = radiusOnScreen(far.distance, height) + height * (narrow ? 0.1 : 0.145);
  const across = ((OUTSIDE.indexOf(id) + 0.5) / OUTSIDE.length - 0.5) * width;
  const angle =
    narrow && width / height < 1.5
      ? Math.asin(across / radius)
      : ((narrow ? ARC_SHORT : ARC)[id] * Math.PI) / 180;
  return [
    width * (0.5 + far.shiftX) + Math.sin(angle) * radius,
    height * (0.5 + far.shiftY) - Math.cos(angle) * radius,
  ];
}
