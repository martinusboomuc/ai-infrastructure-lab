import { Color, Group, Vector3 } from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { onGlobe } from "./geo";
import type { Coordinates } from "./sun";

const SEGMENTS = 120;

export interface LinkStyle {
  strands: number;
  // Height of the arc over the surface and width of the band, in Earth radii.
  height: number;
  width: number;
  turns: number;
  // How far the path leans to one side, so two links between the same places stay apart.
  bow?: number;
  from: string;
  to: string;
}

// A link between two places, drawn as the guilloche of a banknote: thin strands that twist around
// one arc.
export class Link {
  readonly group = new Group();
  private readonly a: Vector3;
  private readonly b: Vector3;
  private readonly angle: number;
  private readonly side: Vector3;
  private readonly strands: Line2[] = [];
  private readonly style: LinkStyle;

  constructor(from: Coordinates, to: Coordinates, style: LinkStyle) {
    this.style = style;
    this.a = onGlobe(from);
    this.b = onGlobe(to);
    this.angle = this.a.angleTo(this.b);
    this.side = new Vector3().crossVectors(this.a, this.b).normalize();

    const start = new Color(style.from);
    const middle = new Color(style.to);
    const color = new Color();
    for (let strand = 0; strand < style.strands; strand++) {
      const positions: number[] = [];
      const colors: number[] = [];
      for (let i = 0; i <= SEGMENTS; i++) {
        const t = i / SEGMENTS;
        const spread = Math.sin(Math.PI * t) ** 0.7 * style.width;
        const phase = Math.PI * style.turns * t + strand * 0.3;
        const point = this.pointAt(t)
          .addScaledVector(this.side, spread * Math.cos(phase))
          .multiplyScalar(1 + spread * 0.55 * Math.sin(phase));
        positions.push(point.x, point.y, point.z);
        color.copy(start).lerp(middle, 0.5 - 0.5 * Math.cos(2 * Math.PI * t));
        colors.push(color.r, color.g, color.b);
      }
      const geometry = new LineGeometry();
      geometry.setPositions(positions);
      geometry.setColors(colors);
      const material = new LineMaterial({
        vertexColors: true,
        linewidth: 1.5,
        transparent: true,
        opacity: 0.95,
      });
      material.toneMapped = false;
      const line = new Line2(geometry, material);
      line.frustumCulled = false;
      this.strands.push(line);
      this.group.add(line);
    }
    this.draw(0);
  }

  // The path itself, from one end (0) to the other (1).
  pointAt(t: number, target = new Vector3()): Vector3 {
    const { bow = 0, height } = this.style;
    const lift = Math.sin(Math.PI * t);
    return target
      .copy(this.a)
      .multiplyScalar(Math.sin((1 - t) * this.angle) / Math.sin(this.angle))
      .addScaledVector(this.b, Math.sin(t * this.angle) / Math.sin(this.angle))
      .addScaledVector(this.side, bow * lift)
      .normalize()
      .multiplyScalar(1.002 + height * lift);
  }

  // Shows the first `amount` (0 to 1) of the link.
  draw(amount: number) {
    for (const line of this.strands) {
      line.geometry.instanceCount = Math.max(0, Math.round(SEGMENTS * amount));
    }
    this.group.visible = amount > 0;
  }

  dispose() {
    for (const line of this.strands) {
      line.geometry.dispose();
      line.material.dispose();
    }
  }
}
