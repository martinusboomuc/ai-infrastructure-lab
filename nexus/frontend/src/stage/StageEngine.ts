import {
  CanvasTexture,
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { mix } from "../globe/motion";
import { type Machine, Rack } from "../models/rack";
import { createTool, type Tool } from "../models/tool";

export interface ModelSlot {
  id: string;
  element: HTMLElement;
  hovered: boolean;
}

export interface RackSlot {
  element: HTMLElement;
  host: Machine;
  machines: Machine[];
  selected: string | null;
  // Called in every frame, for the page to place its labels beside the units.
  onFrame: () => void;
}

const FIELD_OF_VIEW = 28;
// From the middle of the rack to its front, which is what has to fit.
const DEPTH_IN_FRONT = 0.9;
const VISIBLE_PER_UNIT = 2 * Math.tan((FIELD_OF_VIEW / 2) * (Math.PI / 180));

function groundShadow(): Mesh {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const context = canvas.getContext("2d");
  if (context) {
    const fade = context.createRadialGradient(128, 128, 10, 128, 128, 128);
    fade.addColorStop(0, "rgba(10,16,50,.55)");
    fade.addColorStop(1, "rgba(10,16,50,0)");
    context.fillStyle = fade;
    context.fillRect(0, 0, 256, 256);
  }
  const shadow = new Mesh(
    new PlaneGeometry(4.6, 3.2).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      map: new CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    }),
  );
  shadow.position.y = 0.005;
  return shadow;
}

// One canvas behind the page. The page lays out empty boxes (slots) and this draws a service, or
// the rack, over each one that is on screen. So the layout, the text and the links are plain HTML.
export class StageEngine {
  private readonly renderer: WebGLRenderer;
  private readonly calm: boolean;
  private readonly slots: Set<ModelSlot>;
  private readonly flat = new Scene();
  private readonly flatCamera = new OrthographicCamera(-1, 1, 1, -1, -900, 900);
  private readonly room = new Scene();
  private readonly roomCamera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 80);
  private readonly lights: DirectionalLight[] = [];
  private readonly tools = new Map<string, Tool>();
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly point = new Vector3();
  private readonly shadow = groundShadow();
  private rack: Rack | null = null;
  private rackSlot: RackSlot | null = null;
  private hoveredMachine: string | null = null;
  // Where the camera stands around the rack: 0 for all of it, 1 for one machine.
  private closeness = 0;
  private dark = true;
  private frameRequest = 0;

  // Throws when the browser cannot give a WebGL 2 context.
  constructor(host: HTMLElement, slots: Set<ModelSlot>, calm: boolean) {
    this.slots = slots;
    this.calm = calm;
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.autoClear = false;
    host.append(this.renderer.domElement);

    const generator = new PMREMGenerator(this.renderer);
    const environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
    generator.dispose();
    for (const scene of [this.flat, this.room]) {
      const light = new DirectionalLight("#fff", 1.6);
      light.position.set(3, 5, 6);
      this.lights.push(light);
      scene.add(light);
      scene.environment = environment;
    }
    this.flatCamera.position.z = 10;
    this.room.add(this.shadow);
    this.resize();
    addEventListener("resize", this.resize);
    this.setDark(true);
  }

  dispose() {
    cancelAnimationFrame(this.frameRequest);
    removeEventListener("resize", this.resize);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // Draws until there is nothing left to draw.
  wake() {
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = requestAnimationFrame(this.draw);
  }

  setDark(dark: boolean) {
    this.dark = dark;
    for (const light of this.lights) light.intensity = dark ? 1.1 : 1.7;
    for (const scene of [this.flat, this.room]) scene.environmentIntensity = dark ? 0.8 : 1.05;
    // On a dark page there is nothing for a shadow to darken.
    this.shadow.visible = !dark;
    for (const tool of this.tools.values()) tool.setDark(dark);
  }

  setRack(slot: RackSlot | null) {
    if (slot && !this.rack) {
      this.rack = new Rack(slot.machines.map((machine) => machine.id));
      this.room.add(this.rack.group);
    }
    if (slot && !this.rackSlot) this.closeness = slot.selected ? 1 : 0;
    this.rackSlot = slot;
    this.hoveredMachine = null;
    if (slot) {
      this.rack?.update(slot.host, slot.machines);
      this.wake();
    }
  }

  // The machine under a point of the page, if any.
  machineAt(x: number, y: number): string | null {
    if (!this.rack || !this.rackSlot) return null;
    const box = this.rackSlot.element.getBoundingClientRect();
    this.pointer.set(
      ((x - box.left) / box.width) * 2 - 1,
      1 - ((y - box.top) / box.height) * 2,
    );
    this.raycaster.setFromCamera(this.pointer, this.roomCamera);
    const [hit] = this.raycaster.intersectObject(this.rack.group, true);
    this.hoveredMachine = hit?.object.userData.machine ?? null;
    return this.hoveredMachine;
  }

  leaveRack() {
    this.hoveredMachine = null;
  }

  // The right edge of a machine, in pixels from the top left corner of the rack's box.
  besideMachine(id: string): [x: number, y: number] | null {
    const unit = this.rack?.units.get(id);
    if (!unit || !this.rackSlot) return null;
    this.point.set(1.6, unit.group.position.y, 0.9).project(this.roomCamera);
    const { clientWidth, clientHeight } = this.rackSlot.element;
    return [((this.point.x + 1) / 2) * clientWidth, ((1 - this.point.y) / 2) * clientHeight];
  }

  private readonly resize = () => {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.flatCamera.left = -innerWidth / 2;
    this.flatCamera.right = innerWidth / 2;
    this.flatCamera.top = innerHeight / 2;
    this.flatCamera.bottom = -innerHeight / 2;
    this.flatCamera.updateProjectionMatrix();
  };

  private readonly draw = (now: number) => {
    const { renderer } = this;
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, innerWidth, innerHeight);
    renderer.clear();
    if (this.slots.size === 0 && !this.rackSlot) return;
    this.frameRequest = requestAnimationFrame(this.draw);
    if (this.rackSlot) this.drawRack(this.rackSlot);
    this.drawTools(now);
  };

  private drawTools(now: number) {
    for (const tool of this.tools.values()) tool.group.visible = false;
    let index = 0;
    for (const { id, element, hovered } of this.slots) {
      index++;
      const box = element.getBoundingClientRect();
      if (box.bottom < 0 || box.top > innerHeight || box.width === 0) continue;
      let tool = this.tools.get(id);
      if (!tool) {
        tool = createTool(id, { base: true });
        tool.setDark(this.dark);
        this.tools.set(id, tool);
        this.flat.add(tool.group);
      }
      const { group, body } = tool;
      group.visible = true;
      group.position.set(
        box.left + box.width / 2 - innerWidth / 2,
        innerHeight / 2 - (box.top + box.height * 0.46),
        0,
      );
      const size = Math.min(box.height, box.width * 1.1) * 0.6 * (hovered ? 1.12 : 1);
      const current = group.scale.x;
      group.scale.setScalar(this.calm || current <= 1 ? size : mix(current, size, 0.18));
      const sway = Math.sin(now * 0.0007 + index * 1.7) * (hovered ? 0.55 : 0.24);
      body.rotation.set(0.1, -0.28 + (this.calm ? 0 : sway), 0);
    }
    this.renderer.clearDepth();
    this.renderer.render(this.flat, this.flatCamera);
  }

  private drawRack(slot: RackSlot) {
    const { rack, roomCamera: camera, renderer } = this;
    if (!rack) return;
    const follow = this.calm ? 1 : 0.12;
    this.closeness = mix(this.closeness, slot.selected ? 1 : 0, follow);
    for (const [id, { group, front }] of rack.units) {
      const selected = slot.selected === id;
      const hovered = this.hoveredMachine === id && !selected;
      const out = selected ? 0.62 : hovered ? 0.16 : 0;
      group.position.z = mix(group.position.z, out, follow);
      const opacity = slot.selected && !selected && !hovered ? 0.28 : 1;
      front.material.opacity = mix(front.material.opacity, opacity, follow);
    }

    const box = slot.element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight) {
      const aspect = box.width / box.height;
      // Far enough for the whole rack, with the front of a pulled-out machine, to fit the box.
      const distance =
        Math.max(4.3 / VISIBLE_PER_UNIT, 4.1 / (VISIBLE_PER_UNIT * aspect)) + DEPTH_IN_FRONT;
      const turn = mix(-0.24, 0.3, this.closeness);
      camera.aspect = aspect;
      camera.position.set(Math.sin(turn) * distance, 2.45, Math.cos(turn) * distance);
      camera.lookAt(0, 1.72, 0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.setViewport(box.left, innerHeight - box.bottom, box.width, box.height);
      renderer.render(this.room, camera);
      renderer.setViewport(0, 0, innerWidth, innerHeight);
    }
    slot.onFrame();
  }
}
