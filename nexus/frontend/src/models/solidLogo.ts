import { ExtrudeGeometry, Group, Mesh, MeshPhysicalMaterial } from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { siCloudflare, siDiscord, siGithub, siTailscale } from "simple-icons";

// The marks come from the simple-icons package and remain their owners' trademarks, used only to
// name the service. "ink" marks are black or white, whichever reads on the sky behind them.
export const LOGOS: Record<string, { path: string; color: string }> = {
  github: { path: siGithub.path, color: "ink" },
  cloudflare: { path: siCloudflare.path, color: `#${siCloudflare.hex}` },
  tailscale: { path: siTailscale.path, color: "ink" },
  discord: { path: siDiscord.path, color: `#${siDiscord.hex}` },
};

export const INK_ON_DARK = "#e4e9fa";
export const INK_ON_LIGHT = "#1a2147";

// A logo as a bevelled solid, about one unit across and centred on its own origin.
export function createSolidLogo(id: string) {
  const { path, color } = LOGOS[id];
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
  geometry.scale(1 / 26, 1 / 26, 1 / 26);
  const material = new MeshPhysicalMaterial({
    color: color === "ink" ? INK_ON_DARK : color,
    metalness: 0.25,
    roughness: 0.32,
    clearcoat: 0.7,
    clearcoatRoughness: 0.25,
  });
  const group = new Group();
  group.add(new Mesh(geometry, material));
  return { group, material, ink: color === "ink" };
}
