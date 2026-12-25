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
import { createSky } from "../globe/sky";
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

// A pool of mist at the foot of the rack: soft puffs, thinner towards the edge.
function mistTexture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const context = canvas.getContext("2d");
  if (context) {
    // A fixed seed: the same mist on every visit.
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 90; i++) {
      const angle = random() * Math.PI * 2;
      const away = random() ** 0.7 * 165;
      const size = 34 + random() * 56;
      const x = 256 + Math.cos(angle) * away;
      const y = 256 + Math.sin(angle) * away;
      const puff = context.createRadialGradient(x, y, 0, x, y, size);
      const strength = 0.16 * (1 - away / 200);
      puff.addColorStop(0, `rgba(120,146,226,${strength})`);
      puff.addColorStop(1, "rgba(120,146,226,0)");
      context.fillStyle = puff;
      context.fillRect(0, 0, 512, 512);
    }
  }
  return new CanvasTexture(canvas);
}

function createMist() {
  const map = mistTexture();
  return [0.02, 0.2, 0.36].map((height) => {
    const layer = new Mesh(
      new PlaneGeometry(9.5, 9.5).rotateX(-Math.PI / 2),
      new MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    layer.position.y = height;
    return layer;
  });
}

// One canvas behind the page. The page lays out empty boxes (slots) and this draws a service, or
// the rack, over each one that is on screen. So the layout, the text and the links are plain HTML.
export class StageEngine {
  private readonly renderer: WebGLRenderer;
  private readonly calm: boolean;
  private readonly slots: Set<ModelSlot>;
  private readonly onLost: () => void;
  private readonly flat = new Scene();
  private readonly flatCamera = new OrthographicCamera(-1, 1, 1, -1, -900, 900);
  private readonly room = new Scene();
  private readonly roomCamera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 80);
  private readonly lights: DirectionalLight[] = [];
  private readonly tools = new Map<string, Tool>();
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly point = new Vector3();
  private readonly mist = createMist();
  private readonly space = new Scene();
  // Wider than the rack's, to hold more stars.
  private readonly spaceCamera = new PerspectiveCamera(48, 1, 0.1, 60);
  private readonly sky: ReturnType<typeof createSky>;
  private skyShown = false;
  private rack: Rack | null = null;
  private rackSlot: RackSlot | null = null;
  private hoveredMachine: string | null = null;
  // Where the camera stands around the rack: 0 for all of it, 1 for one machine.
  private closeness = 0;
  private frameRequest = 0;
  private drawnAt = 0;

  // Throws when the browser cannot give a WebGL 2 context.
  constructor(host: HTMLElement, slots: Set<ModelSlot>, calm: boolean, onLost: () => void) {
    this.slots = slots;
    this.onLost = onLost;
    this.calm = calm;
    this.renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.autoClear = false;
    host.append(this.renderer.domElement);
    this.renderer.domElement.addEventListener("webglcontextlost", onLost);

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
    this.room.add(...this.mist);
    this.sky = createSky(this.renderer.getPixelRatio());
    this.space.add(this.sky.backdrop, this.sky.stars);
    this.resize();
    addEventListener("resize", this.resize);
    this.setSunlit(false);
  }

  dispose() {
    cancelAnimationFrame(this.frameRequest);
    removeEventListener("resize", this.resize);
    this.renderer.domElement.removeEventListener("webglcontextlost", this.onLost);
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  // Draws until there is nothing left to draw.
  wake() {
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = requestAnimationFrame(this.draw);
  }

  // Day and night only move the sun: it is strong and a little warm, the night has only the sky.
  setSunlit(sunlit: boolean) {
    const [toolLight, roomLight] = this.lights;
    toolLight.intensity = sunlit ? 2.6 : 0.9;
    roomLight.intensity = sunlit ? 5 : 0.5;
    for (const light of this.lights) light.color.set(sunlit ? "#ffeccd" : "#b9c8ff");
    this.flat.environmentIntensity = sunlit ? 1.05 : 0.7;
    this.room.environmentIntensity = sunlit ? 1.1 : 0.5;
    this.mist.forEach((layer, index) => {
      layer.material.opacity = (sunlit ? 1 : 0.6) * (1 - index * 0.28);
    });
  }

  // Stars behind the page, as behind the globe, which has its own. They come in slowly, since the
  // globe's faded out.
  setSky(shown: boolean) {
    if (shown && !this.skyShown) this.sky.uniforms.shown.value = 0;
    this.skyShown = shown;
    if (shown) this.wake();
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
    this.pointer.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2);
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
    const box = this.rackSlot.element.getBoundingClientRect();
    return [
      ((this.point.x + 1) / 2) * innerWidth - box.left,
      ((1 - this.point.y) / 2) * innerHeight - box.top,
    ];
  }

  private readonly resize = () => {
    this.renderer.setSize(innerWidth, innerHeight, false);
    this.flatCamera.left = -innerWidth / 2;
    this.flatCamera.right = innerWidth / 2;
    this.flatCamera.top = innerHeight / 2;
    this.flatCamera.bottom = -innerHeight / 2;
    this.flatCamera.updateProjectionMatrix();
    this.spaceCamera.aspect = innerWidth / innerHeight;
    this.spaceCamera.updateProjectionMatrix();
  };

  private readonly draw = (now: number) => {
    const { renderer } = this;
    if (this.slots.size === 0 && !this.rackSlot && !this.skyShown) {
      renderer.clear();
      return;
    }
    this.frameRequest = requestAnimationFrame(this.draw);
    // The sky alone moves too slowly to need every frame.
    if (this.slots.size === 0 && !this.rackSlot && now - this.drawnAt < 60) return;
    this.drawnAt = now;
    renderer.clear();
    if (this.skyShown) this.drawSky(now);
    if (this.rackSlot) this.drawRack(this.rackSlot, now);
    this.drawTools(now);
  };

  private drawSky(now: number) {
    const { uniforms } = this.sky;
    uniforms.shown.value = mix(uniforms.shown.value, 1, this.calm ? 1 : 0.05);
    uniforms.aspect.value = innerWidth / innerHeight;
    // The rack has mist of its own.
    uniforms.mist.value = mix(uniforms.mist.value, this.rackSlot ? 0 : 1, this.calm ? 1 : 0.05);
    if (!this.calm) {
      uniforms.time.value = now * 0.001;
      uniforms.drift.value.x = Math.sin(now * 0.000012) * 0.035;
      this.spaceCamera.rotation.y = now * 0.000004;
    }
    this.renderer.render(this.space, this.spaceCamera);
    this.renderer.clearDepth();
  }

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

  private drawRack(slot: RackSlot, now: number) {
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

    if (!this.calm) {
      this.mist.forEach((layer, index) => {
        layer.rotation.y = now * 0.00003 * (index % 2 ? -1 : 1) + index * 2;
      });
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
      // Framed by the box and drawn on the whole canvas, so the mist does not end at its edge.
      camera.setViewOffset(box.width, box.height, -box.left, -box.top, innerWidth, innerHeight);
      camera.updateMatrixWorld();
      renderer.render(this.room, camera);
    }
    slot.onFrame();
  }
}
