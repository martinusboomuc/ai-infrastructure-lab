import { Vector3 } from "three";
import { type Coordinates, RAD } from "./sun";

// A point on a sphere of radius `radius`, placed the way three.js wraps an equirectangular image
// around a SphereGeometry, so a coordinate lands on the same place in the texture.
export function onGlobe([latitude, longitude]: Coordinates, radius = 1): Vector3 {
  const lat = latitude * RAD;
  const lon = longitude * RAD;
  return new Vector3(
    Math.cos(lat) * Math.cos(lon),
    Math.sin(lat),
    -Math.cos(lat) * Math.sin(lon),
  ).multiplyScalar(radius);
}
