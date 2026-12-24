import {
  CanvasTexture,
  CylinderGeometry,
  Group,
  type Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  SRGBColorSpace,
} from "three";
import { box, mesh } from "./emblems";

export interface Machine {
  id: string;
  online: boolean;
  cpu: number | null;
  memory: number | null;
}

const WIDTH = 2.9;
const HEIGHT = 3.5;
const DEPTH = 1.7;
const FONT = '"Libertinus Sans", Optima, sans-serif';

const INKS: Record<string, [string, string]> = {
  "k8s-01": ["#7a4fc0", "#d13d78"],
  "docker-01": ["#d9607f", "#c9962a"],
  "monitoring-01": ["#c9962a", "#1f8f8f"],
};

const figures = ({ online, cpu, memory }: Machine) =>
  !online
    ? "off"
    : cpu === null || memory === null
      ? "on, no metrics"
      : `CPU ${Math.round(cpu)}%, memory ${Math.round(memory)}%`;

// The front of a machine: its name, its load, and an engraving whose height is its memory in use.
function drawFront(canvas: HTMLCanvasElement, machine: Machine) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.fillStyle = "#0c1230";
  context.fillRect(0, 0, width, height);
  context.fillStyle = "#f4f8fd";
  context.font = `64px ${FONT}`;
  context.fillText(machine.id, 34, 86);
  context.fillStyle = "#aeb8e0";
  context.font = `38px ${FONT}`;
  context.textAlign = "right";
  context.fillText(figures(machine), width - 34, 82);
  context.textAlign = "left";

  const [edge, middle] = INKS[machine.id] ?? ["#7a86b8", "#aeb8e0"];
  const ink = context.createLinearGradient(34, 0, width - 34, 0);
  ink.addColorStop(0, edge);
  ink.addColorStop(0.5, middle);
  ink.addColorStop(1, edge);
  context.strokeStyle = ink;
  context.lineWidth = 1.8;
  const swing = machine.online ? 18 + (machine.memory ?? 0) * 0.62 : 0;
  for (let strand = 0; strand < 20; strand++) {
    context.beginPath();
    for (let i = 0; i <= 300; i++) {
      const t = i / 300;
      const envelope = 0.75 + 0.25 * Math.sin(t * Math.PI * 2 + strand * 0.05);
      const y = 200 + swing * Math.cos(t * Math.PI * 7 + strand * 0.16) * envelope;
      context.lineTo(34 + t * (width - 68), y);
    }
    context.stroke();
  }
}

function drawHost(canvas: HTMLCanvasElement, host: Machine) {
  const context = canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#f4f8fd";
  context.font = `56px ${FONT}`;
  context.fillText(host.id, 34, 92);
  context.fillStyle = "#aeb8e0";
  context.font = `38px ${FONT}`;
  context.textAlign = "right";
  context.fillText(figures(host), canvas.width - 34, 90);
  context.textAlign = "left";
}

function canvasTexture(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return { canvas, texture };
}

export interface Unit {
  group: Group;
  front: Mesh<PlaneGeometry, MeshBasicMaterial>;
}

// The physical server as a rack: the host on top and one unit per virtual machine.
export class Rack {
  readonly group = new Group();
  readonly units = new Map<string, Unit>();
  private readonly host = canvasTexture(1100, 150);
  private readonly fronts = new Map<string, ReturnType<typeof canvasTexture>>();
  private drawn = "";

  constructor(ids: string[]) {
    const dark = new MeshPhysicalMaterial({
      color: "#232c55",
      metalness: 0.1,
      roughness: 0.6,
      envMapIntensity: 0.7,
    });
    const light = new MeshPhysicalMaterial({
      color: "#3a4678",
      metalness: 0.3,
      roughness: 0.36,
      clearcoat: 0.5,
    });
    for (const side of [-1, 1]) {
      this.group.add(mesh(box(0.09, HEIGHT, DEPTH, 0.03), dark, (side * WIDTH) / 2, HEIGHT / 2));
      for (let i = 0; i < 12; i++) {
        const screw = new CylinderGeometry(0.013, 0.013, 0.02, 10).rotateX(Math.PI / 2);
        this.group.add(mesh(screw, light, (side * WIDTH) / 2, 0.35 + i * 0.26, DEPTH / 2));
      }
    }
    const hostLabel = new MeshBasicMaterial({
      map: this.host.texture,
      transparent: true,
      toneMapped: false,
    });
    this.group.add(
      mesh(box(WIDTH + 0.12, 0.1, DEPTH + 0.06, 0.04), dark, 0, HEIGHT),
      mesh(box(WIDTH + 0.12, 0.16, DEPTH + 0.06, 0.05), dark, 0, 0.08),
      mesh(box(WIDTH, HEIGHT, 0.05), dark, 0, HEIGHT / 2, -DEPTH / 2 + 0.03),
      mesh(box(WIDTH - 0.14, 0.42, 0.1, 0.02), dark, 0, HEIGHT - 0.32, DEPTH / 2 - 0.09),
      mesh(new PlaneGeometry(2.6, 0.355), hostLabel, 0, HEIGHT - 0.32, DEPTH / 2 - 0.035),
    );

    ids.forEach((id, index) => {
      const face = canvasTexture(1100, 300);
      this.fronts.set(id, face);
      const group = new Group();
      group.position.y = 2.45 - index * 0.82;
      const material = new MeshBasicMaterial({
        map: face.texture,
        toneMapped: false,
        transparent: true,
      });
      const front = mesh(new PlaneGeometry(2.6, 0.709), material, 0, 0, DEPTH / 2 - 0.012);
      group.add(mesh(box(WIDTH - 0.14, 0.75, DEPTH - 0.12, 0.03), light, 0, 0, -0.04), front);
      for (const side of [-1, 1]) {
        group.add(mesh(box(0.04, 0.34, 0.09, 0.015), light, side * 1.335, 0, DEPTH / 2 + 0.03));
      }
      group.traverse((object) => {
        object.userData.machine = id;
      });
      this.group.add(group);
      this.units.set(id, { group, front: front as Unit["front"] });
    });
  }

  // Draws the figures again, only when one of them has changed.
  update(host: Machine, machines: Machine[]) {
    const next = [host, ...machines].map((m) => m.id + figures(m)).join();
    if (next === this.drawn) return;
    this.drawn = next;
    drawHost(this.host.canvas, host);
    this.host.texture.needsUpdate = true;
    for (const machine of machines) {
      const face = this.fronts.get(machine.id);
      if (!face) continue;
      drawFront(face.canvas, machine);
      face.texture.needsUpdate = true;
    }
  }
}
