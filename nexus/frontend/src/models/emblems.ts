import {
  type BufferGeometry,
  CapsuleGeometry,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  Shape,
  SphereGeometry,
  SplineCurve,
  TorusGeometry,
  Vector2,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

const DARK = "#1a2147";

export const surface = (color: string) =>
  new MeshPhysicalMaterial({
    color,
    metalness: 0.25,
    roughness: 0.32,
    clearcoat: 0.7,
    clearcoatRoughness: 0.25,
  });

export function mesh(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0): Mesh {
  const result = new Mesh(geometry, material);
  result.position.set(x, y, z);
  return result;
}

export const box = (width: number, height: number, depth: number, radius = 0.02) =>
  new RoundedBoxGeometry(width, height, depth, 3, radius);

const cylinder = (radius: number, height: number, segments = 48) =>
  new CylinderGeometry(radius, radius, height, segments);

// Each builds an object about one unit across, centred on its own origin.
const BUILD = {
  bank(group: Group, main: Material) {
    group.add(mesh(box(0.94, 0.08, 0.46), main, 0, -0.36));
    for (const x of [-0.32, -0.107, 0.107, 0.32]) {
      group.add(mesh(new CylinderGeometry(0.05, 0.058, 0.46, 24), main, x, -0.09, 0.13));
    }
    group.add(mesh(box(0.78, 0.46, 0.2), main, 0, -0.09, -0.08));
    group.add(mesh(box(0.92, 0.07, 0.44), main, 0, 0.17));
    const roof = new Shape([new Vector2(-0.48, 0), new Vector2(0.48, 0), new Vector2(0, 0.24)]);
    const pediment = new ExtrudeGeometry(roof, { depth: 0.42, bevelEnabled: false });
    pediment.translate(0, 0.21, -0.21);
    group.add(mesh(pediment, main));
  },
  storage(group: Group, main: Material) {
    const dark = surface(DARK);
    for (const y of [-0.27, 0, 0.27]) group.add(mesh(cylinder(0.42, 0.2, 56), main, 0, y));
    for (const y of [-0.135, 0.135]) group.add(mesh(cylinder(0.37, 0.08, 56), dark, 0, y));
  },
  container(group: Group, main: Material) {
    group.add(mesh(box(0.98, 0.46, 0.42), main));
    for (let i = -4; i <= 4; i++) group.add(mesh(box(0.045, 0.4, 0.47, 0.01), main, i * 0.105));
  },
  globe(group: Group, main: Material) {
    group.add(mesh(new SphereGeometry(0.36, 40, 28), main));
    const lines = surface("#f4f8fd");
    for (const turn of [0, Math.PI / 3, -Math.PI / 3]) {
      const meridian = mesh(new TorusGeometry(0.368, 0.011, 10, 72), lines);
      meridian.rotation.y = turn;
      group.add(meridian);
    }
    const equator = mesh(new TorusGeometry(0.368, 0.011, 10, 72), lines);
    equator.rotation.x = Math.PI / 2;
    group.add(equator);
  },
  sheet(group: Group, main: Material) {
    group.add(mesh(box(0.7, 0.92, 0.07), surface("#d3daf0")));
    group.add(mesh(new TorusGeometry(0.14, 0.035, 12, 48), main, -0.13, 0.2, 0.05));
    for (const [y, width] of [
      [-0.02, 0.42],
      [-0.14, 0.5],
      [-0.26, 0.5],
      [-0.38, 0.3],
    ]) {
      group.add(mesh(box(width, 0.045, 0.03, 0.01), main, -0.27 + width / 2, y, 0.045));
    }
  },
  bell(group: Group, main: Material) {
    const bell = new Group();
    const outline = [
      [0.03, 0.34],
      [0.13, 0.31],
      [0.2, 0.2],
      [0.23, 0.02],
      [0.27, -0.14],
      [0.38, -0.27],
      [0.38, -0.32],
      [0.32, -0.32],
    ].map(([x, y]) => new Vector2(x, y));
    const body = new LatheGeometry(new SplineCurve(outline).getPoints(40), 56);
    bell.add(
      mesh(body, main),
      mesh(new TorusGeometry(0.07, 0.025, 12, 32), main, 0, 0.4),
      mesh(new SphereGeometry(0.085, 28, 20), surface("#f0d48a"), 0, -0.36),
    );
    main.side = DoubleSide;
    bell.rotation.z = 0.16;
    group.add(bell);
  },
  card(group: Group, main: Material) {
    const card = new Group();
    const light = surface("#d3daf0");
    card.add(
      mesh(box(1.04, 0.66, 0.05, 0.025), main),
      mesh(box(0.17, 0.13, 0.03, 0.012), surface("#e0b655"), -0.32, 0.08, 0.026),
    );
    for (const x of [-0.31, -0.1, 0.11, 0.32]) {
      card.add(mesh(box(0.15, 0.04, 0.02, 0.008), light, x, -0.11, 0.026));
    }
    card.add(mesh(box(0.36, 0.035, 0.02, 0.008), light, -0.205, -0.22, 0.026));
    for (const x of [0.27, 0.36]) {
      card.add(mesh(new TorusGeometry(0.07, 0.014, 10, 40), light, x, 0.19, 0.028));
    }
    card.rotation.z = 0.12;
    group.add(card);
  },
  key(group: Group, main: Material) {
    const key = new Group();
    key.add(
      mesh(new TorusGeometry(0.2, 0.07, 16, 48), main, -0.3),
      mesh(cylinder(0.055, 0.62, 20).rotateZ(Math.PI / 2), main, 0.2),
      mesh(box(0.08, 0.2, 0.09), main, 0.44, -0.1),
      mesh(box(0.08, 0.15, 0.09), main, 0.29, -0.08),
    );
    key.rotation.z = 0.5;
    group.add(key);
  },
  cluster(group: Group, main: Material) {
    const outer = surface("#c9b3f0");
    group.add(mesh(new SphereGeometry(0.21, 32, 22), main));
    for (const [x, y, z, radius] of [
      [0.32, 0.16, 0.02, 0.12],
      [-0.3, 0.2, 0.08, 0.13],
      [0.17, -0.32, 0.06, 0.13],
      [-0.24, -0.26, -0.05, 0.11],
      [0.04, 0.37, -0.08, 0.1],
    ]) {
      const away = new Vector3(x, y, z);
      const rod = mesh(cylinder(0.022, away.length(), 10), main, x / 2, y / 2, z / 2);
      rod.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), away.normalize());
      group.add(mesh(new SphereGeometry(radius, 32, 22), outer, x, y, z), rod);
    }
  },
  lens(group: Group, main: Material) {
    const lens = new Group();
    const glass = new MeshPhysicalMaterial({
      color: "#cfe6f5",
      transparent: true,
      opacity: 0.45,
      roughness: 0.05,
    });
    lens.add(
      mesh(new TorusGeometry(0.27, 0.06, 18, 56), main, 0, 0.14),
      mesh(cylinder(0.25, 0.03).rotateX(Math.PI / 2), glass, 0, 0.14),
      mesh(new CapsuleGeometry(0.06, 0.3, 8, 20), main, 0, -0.36),
    );
    lens.rotation.z = 0.7;
    group.add(lens);
  },
  safe(group: Group, main: Material) {
    const dark = surface(DARK);
    group.add(
      mesh(box(0.84, 0.8, 0.5, 0.05), main),
      mesh(box(0.68, 0.64, 0.05, 0.03), surface("#e0b655"), 0, 0, 0.25),
      mesh(new TorusGeometry(0.14, 0.026, 12, 40), dark, 0.06, 0, 0.3),
      mesh(cylinder(0.05, 0.07, 24).rotateX(Math.PI / 2), dark, 0.06, 0, 0.3),
    );
    for (const angle of [0, 2.09, 4.19]) {
      const spoke = mesh(
        box(0.14, 0.024, 0.024, 0.008),
        dark,
        0.06 + 0.07 * Math.cos(angle),
        0.07 * Math.sin(angle),
        0.31,
      );
      spoke.rotation.z = angle;
      group.add(spoke);
    }
  },
  mail(group: Group, main: Material) {
    group.add(mesh(box(0.98, 0.64, 0.09, 0.03), main));
    const flap = new ExtrudeGeometry(
      new Shape([new Vector2(-0.47, 0.3), new Vector2(0.47, 0.3), new Vector2(0, -0.08)]),
      { depth: 0.03, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01 },
    );
    flap.translate(0, 0, 0.05);
    group.add(mesh(flap, surface("#f3c3d6")));
  },
};

export type EmblemKind = keyof typeof BUILD;

export function buildEmblem(kind: EmblemKind, group: Group, main: Material) {
  BUILD[kind](group, main);
}
