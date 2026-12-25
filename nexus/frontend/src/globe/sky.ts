import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  Mesh,
  OneFactor,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector2,
  Vector3,
} from "three";

const BACKDROP = `
uniform vec2 drift;
uniform float aspect, shown, mist, time;
varying vec2 vUv;

float hash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419)) * 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x),
        mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x),
        mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
const mat3 TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64);

void main() {
  // The Milky Way: noise gathered along one diagonal band.
  vec2 q = (vUv - 0.5) * vec2(aspect, 1.0) - drift * 3.0;
  float band = q.y * 0.82 + q.x * 0.50 - 0.12;
  vec3 z = vec3(q * 3.2, 0.4);
  float sum = 0.0, weight = 0.5;
  for (int i = 0; i < 6; i++) { sum += weight * noise(z); z = TURN * z * 2.1; weight *= 0.55; }
  float glow = exp(-band * band * 22.0) * smoothstep(0.28, 0.85, sum + 0.16);
  vec3 color = vec3(0.016, 0.026, 0.066) + vec3(0.10, 0.115, 0.19) * glow * 0.62
    + vec3(0.05, 0.035, 0.05) * glow * glow;
  // Mist along the foot of the page, drifting.
  float low = smoothstep(0.42, 0.0, vUv.y) * mist;
  if (low > 0.0) {
    vec3 m = vec3(vUv.x * aspect * 1.5 + time * 0.012, vUv.y * 3.2, time * 0.02);
    float fog = 0.0, part = 0.5;
    for (int i = 0; i < 4; i++) { fog += part * noise(m); m = TURN * m * 2.0; part *= 0.5; }
    color += vec3(0.24, 0.29, 0.48) * low * low * smoothstep(0.2, 0.8, fog);
  }
  // Breaks up the bands an 8-bit screen shows in a gradient this dark.
  color += (hash(vec3(gl_FragCoord.xy, 3.0)) - 0.5) * 0.006;
  gl_FragColor = vec4(color, shown);
}`;

const STARS = 9000;
// The first ones are spread over the whole sky; the rest are fainter and follow the Milky Way.
const SCATTERED = 3200;

function starGeometry(): BufferGeometry {
  const positions = new Float32Array(STARS * 3);
  const brightness = new Float32Array(STARS);
  const tints = new Float32Array(STARS * 3);
  // A fixed seed: the same sky on every visit.
  let seed = 11;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const pole = new Vector3(0.35, 0.62, 0.7).normalize();
  const star = new Vector3();
  for (let i = 0; i < STARS; i++) {
    const inBand = i >= SCATTERED;
    let length: number;
    do {
      star.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);
      length = star.length();
    } while (
      length > 1 ||
      length < 0.1 ||
      (inBand && Math.abs(star.dot(pole)) / length > 0.05 + 0.2 * random())
    );
    star.multiplyScalar(40 / length).toArray(positions, i * 3);
    brightness[i] = inBand
      ? 0.12 + 0.22 * random()
      : Math.min(1, 0.15 / (random() + 0.03) ** 0.55);
    const t = random();
    const tint =
      t < 0.16 ? [1, 0.8, 0.62] : t < 0.34 ? [1, 0.94, 0.84] : t < 0.72 ? [1, 1, 1] : [0.74, 0.84, 1];
    tints.set(tint, i * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("brightness", new BufferAttribute(brightness, 1));
  geometry.setAttribute("tint", new BufferAttribute(tints, 3));
  return geometry;
}

// Space: stars at any hour. Day and night are the sun on the Earth, not a different sky.
export function createSky(pixelRatio: number) {
  const uniforms = {
    drift: { value: new Vector2() },
    aspect: { value: 1.6 },
    shown: { value: 0 },
    mist: { value: 0 },
    time: { value: 0 },
    pixelRatio: { value: pixelRatio },
  };
  const backdrop = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      uniforms,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      vertexShader: `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }`,
      fragmentShader: BACKDROP,
    }),
  );
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -20;

  const stars = new Points(
    starGeometry(),
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneFactor,
      vertexShader: `
        attribute float brightness;
        attribute vec3 tint;
        uniform float pixelRatio;
        varying vec3 vColor;
        void main() {
          vColor = tint * brightness * 1.7;
          gl_PointSize = pixelRatio * (1.9 + 3.4 * brightness * brightness + 0.8 * brightness);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform float shown;
        varying vec3 vColor;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(vColor * exp(-r * r * 2.4) * step(r, 1.0) * shown, 0.0);
        }`,
    }),
  );
  stars.renderOrder = -10;
  stars.frustumCulled = false;
  return { backdrop, stars, uniforms };
}
