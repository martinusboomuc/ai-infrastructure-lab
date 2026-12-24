import {
  BufferGeometry,
  ExtrudeGeometry,
  Group,
  Line,
  LineBasicMaterial,
  Vector3,
} from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { BRANDS, INK, INK_ON_DARK, INK_ON_LIGHT, UNKNOWN_BRAND } from "./brands";
import { buildEmblem, mesh, surface } from "./emblems";

// A logo as a bevelled solid.
function solid(path: string): ExtrudeGeometry {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`;
  const shapes = new SVGLoader().parse(svg).paths.flatMap((p) => p.toShapes());
  const geometry = new ExtrudeGeometry(shapes, {
    depth: 3.4,
    bevelEnabled: true,
    bevelThickness: 0.4,
    bevelSize: 0.18,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geometry.center();
  // SVG's y axis points down.
  geometry.rotateX(Math.PI);
  return geometry.scale(1 / 26, 1 / 26, 1 / 26);
}

// The engraved rosette a service stands on, drawn with the same lines as the links on the globe.
function rosette(color: string): Group {
  const group = new Group();
  const material = new LineBasicMaterial({ color, transparent: true, opacity: 0.55 });
  for (let ring = 0; ring < 11; ring++) {
    const points: Vector3[] = [];
    for (let i = 0; i <= 240; i++) {
      const angle = (i / 240) * Math.PI * 2;
      const radius = 0.5 + 0.1 * Math.sin(9 * angle + ring * 0.36) + 0.01 * ring;
      points.push(new Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius));
    }
    group.add(new Line(new BufferGeometry().setFromPoints(points), material));
  }
  group.position.y = -0.64;
  group.rotation.x = 0.34;
  return group;
}

export interface Tool {
  group: Group;
  // The part that turns; the rosette under it stands still.
  body: Group;
  setDark: (dark: boolean) => void;
}

// A service as a small object, about one unit across and centred on its own origin.
export function createTool(id: string, { base }: { base: boolean }): Tool {
  const { path, emblem, color } = BRANDS[id] ?? UNKNOWN_BRAND;
  const ink = color === INK;
  const material = surface(ink ? INK_ON_DARK : color);
  const body = new Group();
  if (path) body.add(mesh(solid(path), material));
  else if (emblem) buildEmblem(emblem, body, material);
  const group = new Group();
  group.add(body);
  if (base) group.add(rosette(ink ? "#7a86b8" : color));
  return {
    group,
    body,
    setDark: (dark) => {
      if (ink) material.color.set(dark ? INK_ON_DARK : INK_ON_LIGHT);
    },
  };
}
