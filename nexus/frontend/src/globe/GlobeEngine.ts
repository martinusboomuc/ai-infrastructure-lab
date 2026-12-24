import {
  DirectionalLight,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  NoToneMapping,
  OrthographicCamera,
  PerspectiveCamera,
  PMREMGenerator,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  TextureLoader,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createSolidLogo, INK_ON_DARK, INK_ON_LIGHT } from "../models/solidLogo";
import { createEarth } from "./earth";
import {
  FIELD_OF_VIEW,
  frame,
  isNarrow,
  OUTSIDE,
  outsideSpot,
  ZOOM_MAX,
  ZOOM_MIN,
} from "./framing";
import type { LightMode } from "../light";
import { onGlobe } from "./geo";
import { Link } from "./link";
import { clamp, easeOut, Tween } from "./motion";
import { AZURE, COLORS, colorOf, HOMELAB } from "./places";
import { createSky } from "./sky";
import { type Coordinates, isNight, subsolarPoint } from "./sun";
import cloudsUrl from "./textures/clouds.webp";
import day4k from "./textures/day-4k.webp";
import day8k from "./textures/day-8k.webp";
import night4k from "./textures/night-4k.webp";
import night8k from "./textures/night-8k.webp";
import skyUrl from "./textures/sky.webp";

export interface Device {
  id: string;
  online: boolean;
  place: { name: string; coordinates: Coordinates } | null;
}

// Where an anchor is on screen, in CSS pixels, and how visible what hangs from it should be.
export interface Spot {
  x: number;
  y: number;
  opacity: number;
}

interface DeviceLink {
  place: string;
  link: Link;
  dot: Mesh;
  pulse: Mesh;
  amount: Tween;
  // Set when the device has left or moved: the link retracts, then is removed.
  leaving: boolean;
}

// Each device leans its link differently, so two devices in one city stay two links.
const DEVICE_LINKS: Record<string, { strands: number; bow: number; phase: number }> = {
  macbook: { strands: 9, bow: 0, phase: 0 },
  iphone: { strands: 7, bow: -0.075, phase: 0.4 },
};

// Fixed light directions for the two manual modes, as the point with the sun overhead.
const SUN_DAY: Coordinates = [28, -42];
const SUN_NIGHT: Coordinates = [4, 142];

// The globe, its sky and the logos over it. It owns its canvas and knows nothing of the page: the
// page asks where each anchor is, once per frame, and places its own text there.
export class GlobeEngine {
  private readonly renderer: WebGLRenderer;
  private readonly host: HTMLElement;
  private readonly calm: boolean;
  private readonly onFrame: () => void;

  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.01, 60);
  private readonly flatCamera = new OrthographicCamera(-1, 1, 1, -1, -900, 900);
  private readonly backScene = new Scene();
  private readonly globeScene = new Scene();
  private readonly flatScene = new Scene();
  private readonly flatLight = new DirectionalLight("#fff", 1.6);
  private readonly loader = new TextureLoader();
  private readonly resizeObserver: ResizeObserver;

  private earth: ReturnType<typeof createEarth> | null = null;
  private sky: ReturnType<typeof createSky> | null = null;
  private readonly backbone: Link;
  private readonly devices = new Map<string, DeviceLink>();
  private readonly retired: DeviceLink[] = [];
  private readonly dots = new Set<Mesh>();
  private readonly dotGeometry = new SphereGeometry(1, 20, 14);
  private readonly logos = new Map<string, ReturnType<typeof createSolidLogo>>();
  private hoveredLogo: string | null = null;

  private readonly intro = new Tween(0);
  private readonly dive = new Tween(0);
  private divePlace: Coordinates = HOMELAB;
  private readonly dragLongitude = new Tween(0);
  private readonly dragLatitude = new Tween(0);
  private zoom = 0;
  private zoomTarget = 0;

  private mode: LightMode = "auto";
  private dark = true;
  private readonly sunTarget = new Vector3();
  private sunCheckedAt = 0;

  private width = 1;
  private height = 1;
  private frameRequest = 0;
  private active = true;
  private disposed = false;
  private readonly abort = new AbortController();
  private readonly scratch = new Vector3();
  private readonly toCamera = new Vector3();

  // Throws when the browser cannot give a WebGL 2 context.
  constructor(host: HTMLElement, options: { calm: boolean; onFrame: () => void; onLost: () => void }) {
    this.host = host;
    this.calm = options.calm;
    this.onFrame = options.onFrame;

    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.autoClear = false;
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    host.append(canvas);
    canvas.addEventListener(
      "webglcontextlost",
      () => {
        if (!this.disposed) options.onLost();
      },
      { signal: this.abort.signal },
    );

    const generator = new PMREMGenerator(renderer);
    this.flatScene.environment = generator.fromScene(new RoomEnvironment(), 0.04).texture;
    generator.dispose();
    this.flatLight.position.set(3, 5, 6);
    this.flatScene.add(this.flatLight);
    this.flatCamera.position.z = 10;

    this.backbone = new Link(HOMELAB, AZURE, {
      strands: 5,
      height: 0.022,
      width: 0.006,
      turns: 4,
      from: "#e0a52e",
      to: "#f0c566",
    });

    for (const id of OUTSIDE) {
      const logo = createSolidLogo(id);
      logo.group.visible = false;
      this.logos.set(id, logo);
      this.flatScene.add(logo.group);
    }

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(host);
    this.resize();
    this.listen(canvas);
    this.setLight("auto");
  }

  // Loads the textures and starts drawing. Resolves when the globe is ready to be shown.
  async start(): Promise<void> {
    const pixels = Math.max(this.width, this.height) * this.renderer.getPixelRatio();
    const large = this.renderer.capabilities.maxTextureSize >= 8192 && pixels > 1600;
    const [day, night, clouds, daySky] = await Promise.all(
      [large ? day8k : day4k, large ? night8k : night4k, cloudsUrl, skyUrl].map((url) =>
        this.loader.loadAsync(url),
      ),
    );
    if (this.disposed) {
      for (const texture of [day, night, clouds, daySky]) texture.dispose();
      return;
    }
    for (const texture of [day, night, clouds]) {
      texture.wrapS = RepeatWrapping;
      texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    }
    this.earth = createEarth({ day, night, clouds });
    this.earth.uniforms.sun.value.copy(this.sunTarget);
    this.earth.group.add(this.backbone.group);
    this.globeScene.add(this.earth.group);
    for (const { link, dot, pulse } of this.devices.values()) {
      this.earth.group.add(link.group, dot, pulse);
    }
    this.addDot(HOMELAB, COLORS.homelab, 0.0066);
    this.addDot(AZURE, COLORS.azure, 0.0056);

    this.sky = createSky(daySky, this.renderer.getPixelRatio());
    this.sky.uniforms.night.value = this.dark ? 1 : 0;
    this.backScene.add(this.sky.backdrop, this.sky.stars);

    this.intro.go(1, this.calm ? 0 : 2400);
    this.frameRequest = requestAnimationFrame(this.draw);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameRequest);
    this.abort.abort();
    this.resizeObserver.disconnect();
    for (const { link } of [...this.devices.values(), ...this.retired]) link.dispose();
    this.backbone.dispose();
    for (const uniform of [
      this.earth?.uniforms.dayMap,
      this.earth?.uniforms.nightMap,
      this.earth?.uniforms.cloudMap,
      this.sky?.uniforms.dayMap,
    ]) {
      uniform?.value.dispose();
    }
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  setActive(active: boolean) {
    if (active === this.active) return;
    this.active = active;
    cancelAnimationFrame(this.frameRequest);
    if (active && this.sky) this.frameRequest = requestAnimationFrame(this.draw);
  }

  setLight(mode: LightMode) {
    this.mode = mode;
    this.updateSun();
  }

  setHoveredLogo(id: string | null) {
    this.hoveredLogo = id;
  }

  zoomBy(amount: number) {
    this.zoomTarget = clamp(this.zoomTarget + amount, ZOOM_MIN, ZOOM_MAX);
  }

  // Close enough that the globe fills the page, and text beside it needs a darker ground.
  get isNear() {
    return this.zoom > 0.3;
  }

  resetView() {
    this.zoomTarget = 0;
    this.dragLongitude.go(0, this.calm ? 0 : 1000, easeOut);
    this.dragLatitude.go(0, this.calm ? 0 : 1000, easeOut);
  }

  // Brings the camera down to a place. Resolves when the page behind it can be shown.
  async diveTo(place: Coordinates): Promise<void> {
    if (this.calm) return;
    this.divePlace = place;
    this.dive.go(1, 1500);
    await new Promise((resolve) => setTimeout(resolve, 1050));
  }

  // The way back up, after the page has been away.
  surface() {
    if (this.dive.value === 0 && this.dive.target === 0) return;
    this.dive.set(0.8);
    this.dive.go(0, this.calm ? 0 : 1300);
  }

  setDevices(devices: Device[]) {
    for (const device of devices) {
      const current = this.devices.get(device.id);
      // A device beside the homelab has no distance to draw.
      const place =
        device.online && device.place && !samePlace(device.place.coordinates, HOMELAB)
          ? device.place
          : null;
      if (current && current.place !== place?.name) {
        this.devices.delete(device.id);
        current.leaving = true;
        current.amount.go(0, this.calm ? 0 : 1100);
        this.retired.push(current);
      }
      if (place && current?.place !== place.name) this.addDevice(device.id, place);
    }
  }

  // The screen position of a place, a device or an outside logo. Null when it is not on the globe.
  spot(anchor: string): Spot | null {
    const free = this.intro.value * (1 - this.dive.value);
    if (this.logos.has(anchor)) {
      const [x, y] = outsideSpot(anchor, this.width, this.height);
      return { x, y, opacity: this.logoPresence() };
    }
    const device = this.devices.get(anchor);
    if (device) {
      return this.project(device.dot.position, free * clamp(device.amount.value * 2 - 1, 0, 1));
    }
    if (anchor === "homelab") return this.project(onGlobe(HOMELAB), free);
    if (anchor === "azure") return this.project(onGlobe(AZURE), free);
    return null;
  }

  private logoPresence() {
    return clamp(1 - this.zoom * 3.2, 0, 1) * (1 - this.dive.value) * this.intro.value;
  }

  private project(position: Vector3, opacity: number): Spot {
    const point = this.scratch.copy(position);
    // Behind the horizon when the surface there faces away from the camera.
    const facing = this.toCamera
      .copy(this.camera.position)
      .sub(point)
      .normalize()
      .dot(point.clone().normalize());
    point.project(this.camera);
    return {
      x: ((point.x + 1) / 2) * this.width,
      y: ((1 - point.y) / 2) * this.height,
      opacity: opacity * clamp((facing - 0.05) * 12, 0, 1),
    };
  }

  private addDot(place: Coordinates, color: string, size: number): Mesh {
    const dot = this.createDot(color, size);
    dot.position.copy(onGlobe(place));
    this.earth?.group.add(dot);
    return dot;
  }

  private createDot(color: string, size: number): Mesh {
    const dot = new Mesh(this.dotGeometry, new MeshBasicMaterial({ color, toneMapped: false }));
    dot.userData.size = size;
    dot.scale.setScalar(size);
    this.dots.add(dot);
    return dot;
  }

  private addDevice(id: string, place: { name: string; coordinates: Coordinates }) {
    const color = colorOf(id);
    const { strands, bow } = DEVICE_LINKS[id] ?? { strands: 7, bow: 0.075 };
    const link = new Link(place.coordinates, HOMELAB, {
      strands,
      bow,
      height: 0.085,
      width: 0.016,
      turns: 5,
      from: color,
      to: COLORS.homelab,
    });
    const dot = this.createDot(color, 0.0056);
    dot.position.copy(onGlobe(place.coordinates));
    const pulse = this.createDot("#ffffff", 0.0036);
    pulse.visible = false;
    this.earth?.group.add(link.group, dot, pulse);
    const amount = new Tween(0);
    amount.go(1, this.calm ? 0 : 1100);
    this.devices.set(id, { place: place.name, link, dot, pulse, amount, leaving: false });
  }

  private removeDevice(device: DeviceLink) {
    device.link.group.removeFromParent();
    device.link.dispose();
    for (const mesh of [device.dot, device.pulse]) {
      mesh.removeFromParent();
      (mesh.material as MeshBasicMaterial).dispose();
      this.dots.delete(mesh);
    }
  }

  private updateSun() {
    this.sunCheckedAt = performance.now();
    const place =
      this.mode === "day"
        ? SUN_DAY
        : this.mode === "night"
          ? SUN_NIGHT
          : subsolarPoint(new Date());
    this.sunTarget.copy(onGlobe(place));
    this.dark = this.mode === "night" || (this.mode === "auto" && isNight(HOMELAB, new Date()));
    this.flatLight.intensity = this.dark ? 1.1 : 1.7;
    this.flatScene.environmentIntensity = this.dark ? 0.8 : 1.05;
    for (const { ink, material } of this.logos.values()) {
      if (ink) material.color.set(this.dark ? INK_ON_DARK : INK_ON_LIGHT);
    }
  }

  private resize() {
    const { clientWidth, clientHeight } = this.host;
    if (clientWidth === 0 || clientHeight === 0) return;
    this.width = clientWidth;
    this.height = clientHeight;
    this.renderer.setSize(clientWidth, clientHeight, false);
    this.camera.aspect = clientWidth / clientHeight;
    this.flatCamera.left = -clientWidth / 2;
    this.flatCamera.right = clientWidth / 2;
    this.flatCamera.top = clientHeight / 2;
    this.flatCamera.bottom = -clientHeight / 2;
    this.flatCamera.updateProjectionMatrix();
  }

  private listen(canvas: HTMLCanvasElement) {
    const { signal } = this.abort;
    const pointers = new Map<number, { x: number; y: number }>();
    let pinch = 0;

    canvas.addEventListener(
      "pointerdown",
      (event) => {
        canvas.setPointerCapture(event.pointerId);
        pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        pinch = 0;
      },
      { signal },
    );
    canvas.addEventListener(
      "pointermove",
      (event) => {
        const last = pointers.get(event.pointerId);
        if (!last) return;
        const dx = event.clientX - last.x;
        const dy = event.clientY - last.y;
        last.x = event.clientX;
        last.y = event.clientY;
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          const gap = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinch > 0) this.zoomBy((gap - pinch) * 0.006);
          pinch = gap;
          return;
        }
        // Slower up close, so the ground follows the finger at any height.
        const degreesPerPixel = 0.075 * this.framing().distance + 0.012;
        this.dragLongitude.set(this.dragLongitude.value - dx * degreesPerPixel);
        this.dragLatitude.set(this.dragLatitude.value + dy * degreesPerPixel);
      },
      { signal },
    );
    const release = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
      // Back to the lab by the short way round.
      this.dragLongitude.set(((((this.dragLongitude.value + 180) % 360) + 360) % 360) - 180);
      const duration = this.calm ? 0 : 1000;
      this.dragLongitude.go(0, duration, easeOut);
      this.dragLatitude.go(0, duration, easeOut);
    };
    canvas.addEventListener("pointerup", release, { signal });
    canvas.addEventListener("pointercancel", release, { signal });
    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        this.zoomBy(-event.deltaY * 0.0022);
      },
      { signal, passive: false },
    );
  }

  private framing() {
    return frame({
      narrow: isNarrow(this.width, this.height),
      zoom: this.zoom,
      dragLongitude: this.dragLongitude.value,
      dragLatitude: this.dragLatitude.value,
      intro: this.intro.value,
      dive: this.dive.value,
      divePlace: this.divePlace,
    });
  }

  private readonly draw = (now: number) => {
    if (this.disposed || !this.active || !this.earth || !this.sky) return;
    this.frameRequest = requestAnimationFrame(this.draw);

    const follow = this.calm ? 1 : 0.06;
    for (const tween of [this.intro, this.dive, this.dragLongitude, this.dragLatitude]) {
      tween.step(now);
    }
    this.zoom += (this.zoomTarget - this.zoom) * (this.calm ? 1 : 0.085);
    if (now - this.sunCheckedAt > 60_000) this.updateSun();

    const sun = this.earth.uniforms.sun.value;
    sun.lerp(this.sunTarget, follow);
    // Halfway between opposite suns there is no direction; go round over the pole.
    if (sun.length() < 0.2) sun.y += 0.2;
    sun.normalize();
    const { night } = this.sky.uniforms;
    night.value += ((this.dark ? 1 : 0) - night.value) * follow;

    this.placeCamera(now);
    this.drawDevices(now);
    this.drawLogos(now);

    const { renderer } = this;
    renderer.clear();
    renderer.toneMapping = NoToneMapping;
    renderer.render(this.backScene, this.camera);
    renderer.clearDepth();
    renderer.render(this.globeScene, this.camera);
    renderer.clearDepth();
    renderer.toneMapping = NeutralToneMapping;
    renderer.render(this.flatScene, this.flatCamera);
    this.onFrame();
  };

  private placeCamera(now: number) {
    const { camera, width, height } = this;
    const view = this.framing();
    camera.position.copy(onGlobe([view.latitude, view.longitude], 1 + view.distance));
    camera.lookAt(0, 0, 0);
    camera.setViewOffset(width, height, -view.shiftX * width, -view.shiftY * height, width, height);
    camera.updateMatrixWorld();

    const dotScale = Math.min(1.3, view.distance / 1.3);
    for (const dot of this.dots) dot.scale.setScalar(dot.userData.size * dotScale);

    if (this.earth) {
      this.earth.uniforms.cloudiness.value = clamp((view.distance - 0.8) / 0.6, 0, 1);
    }
    if (this.sky) {
      const { uniforms, stars } = this.sky;
      uniforms.aspect.value = width / height;
      uniforms.shown.value = clamp(1 - this.dive.value * 1.4, 0, 1);
      uniforms.drift.value.set(
        (this.calm ? 0 : Math.sin(now * 0.000012) * 0.035) + this.dragLongitude.value * 0.0004,
        -this.dragLatitude.value * 0.0004,
      );
      stars.visible = uniforms.night.value > 0.02;
    }
  }

  private drawDevices(now: number) {
    const ready = this.intro.value > 0.9 ? 1 : 0;
    this.backbone.draw(this.intro.value);
    for (const [id, device] of this.devices) {
      device.amount.step(now);
      const amount = device.amount.value * ready;
      device.link.draw(amount);
      device.dot.visible = amount > 0;
      device.pulse.visible = amount === 1 && !this.calm;
      if (device.pulse.visible) {
        const phase = DEVICE_LINKS[id]?.phase ?? 0.7;
        device.link.pointAt((now * 0.00016 + phase) % 1, device.pulse.position);
      }
    }
    for (const device of [...this.retired]) {
      device.amount.step(now);
      device.link.draw(device.amount.value * ready);
      device.pulse.visible = false;
      if (device.amount.value === 0) {
        this.removeDevice(device);
        this.retired.splice(this.retired.indexOf(device), 1);
      }
    }
  }

  private drawLogos(now: number) {
    const presence = this.logoPresence();
    const size = isNarrow(this.width, this.height) ? 40 : 62;
    let index = 0;
    for (const [id, { group }] of this.logos) {
      index++;
      group.visible = presence > 0.02;
      if (!group.visible) continue;
      const [x, y] = outsideSpot(id, this.width, this.height);
      const hovered = this.hoveredLogo === id;
      group.position.set(x - this.width / 2, this.height / 2 - y, 0);
      const target = size * presence * (hovered ? 1.14 : 1);
      const current = group.scale.x;
      group.scale.setScalar(this.calm || current <= 1 ? target : current + (target - current) * 0.18);
      const sway = this.calm ? 0 : Math.sin(now * 0.0007 + index * 1.7) * (hovered ? 0.55 : 0.24);
      group.rotation.set(0.1, -0.28 + sway, 0);
    }
  }
}

function samePlace(a: Coordinates, b: Coordinates) {
  return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5;
}
