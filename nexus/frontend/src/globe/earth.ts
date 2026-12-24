import {
  BackSide,
  CustomBlending,
  Group,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  ShaderMaterial,
  SphereGeometry,
  type Texture,
  Vector3,
} from "three";

const VERTEX = `
varying vec3 vNormalW;
varying vec2 vUv;
varying vec3 vWorld;
void main() {
  vNormalW = normalize(position);
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// Day and night are two photographs, mixed by the angle of the sun at each point. The sea is told
// from the land by its colour, so it alone reflects the sun. Works in display colours throughout,
// so neither the textures nor the output are converted.
const SURFACE = `
uniform sampler2D dayMap, cloudMap, nightMap;
uniform float cloudiness;
uniform vec3 sun;
varying vec3 vNormalW;
varying vec2 vUv;
varying vec3 vWorld;

void main() {
  vec3 normal = normalize(vNormalW);
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 halfway = normalize(sun + view);
  float facing = max(dot(normal, view), 0.0);
  float glint = max(dot(normal, halfway), 0.0);

  vec3 photo = texture2D(dayMap, vUv).rgb;
  float luma = dot(photo, vec3(0.3, 0.59, 0.11));
  // Bluer than anything else, and never as bright as snow.
  float water = smoothstep(0.0, 0.035, photo.b - max(photo.r, photo.g))
    * (1.0 - smoothstep(0.45, 0.65, luma));

  float cloud = texture2D(cloudMap, vUv).r;
  float cloudShadow = texture2D(cloudMap, vUv + vec2(0.0012, 0.001)).r;
  cloud = smoothstep(0.12, 0.9, cloud) * mix(0.3, 0.9, cloudiness);
  cloudShadow *= mix(0.3, 0.9, cloudiness);

  float height = dot(normal, sun);
  float daylight = smoothstep(-0.1, 0.16, height);

  vec3 land = pow(mix(vec3(luma), photo, 0.85), vec3(1.12)) * vec3(1.06, 1.0, 0.93) * 1.12;
  vec3 sea = vec3(0.012, 0.055, 0.125) + photo * vec3(0.18, 0.34, 0.42);
  vec3 day = mix(land, sea, water) * (1.0 - cloudShadow * 0.38);
  day += water * (pow(glint, 70.0) * 0.22 + pow(glint, 14.0) * 0.03)
    * vec3(1.0, 0.93, 0.8) * (1.0 - cloud);
  day = mix(day, vec3(0.97, 0.98, 1.0), cloud) * mix(0.42, 1.12, smoothstep(-0.05, 0.75, height));

  vec3 lights = texture2D(nightMap, vUv).rgb;
  float lamp = smoothstep(0.16, 0.62, lights.r - lights.b * 0.45);
  vec3 night = mix(vec3(0.030, 0.040, 0.072) + vec3(0.045, 0.05, 0.07) * luma,
    vec3(0.009, 0.017, 0.042), water);
  night = mix(night, vec3(0.085, 0.10, 0.15), cloud * 0.35);
  night += (vec3(1.0, 0.70, 0.36) * lamp * 1.15 + vec3(1.0, 0.93, 0.80) * pow(lamp, 3.0) * 0.55)
    * (1.0 - cloud * 0.45);

  vec3 color = mix(night, day, daylight);
  color += vec3(0.75, 0.30, 0.12) * 0.16
    * smoothstep(0.0, 0.45, daylight) * (1.0 - smoothstep(0.45, 1.0, daylight));
  color = mix(color, mix(vec3(0.10, 0.20, 0.46), vec3(0.45, 0.68, 0.96), daylight),
    pow(1.0 - facing, 3.2) * 0.72);
  color += vec3(0.05, 0.10, 0.19) * pow(1.0 - facing, 1.4) * daylight;
  gl_FragColor = vec4(color, 1.0);
}`;

// The atmosphere: a larger shell drawn from the inside, brightest where the line of sight grazes
// the surface.
const HALO = `
uniform vec3 sun;
varying vec3 vWorld;
void main() {
  vec3 ray = normalize(vWorld - cameraPosition);
  float miss = length(cross(cameraPosition, ray));
  float alpha = pow(clamp(1.0 - (miss - 1.0) / 0.16, 0.0, 1.0), 5.0);
  vec3 nearest = normalize(cameraPosition + ray * dot(-cameraPosition, ray));
  float daylight = smoothstep(-0.25, 0.35, dot(nearest, sun));
  vec3 color = mix(vec3(0.12, 0.24, 0.60), vec3(0.38, 0.65, 0.98), daylight);
  alpha *= mix(0.55, 0.6, daylight);
  gl_FragColor = vec4(color * alpha, alpha);
}`;

export interface EarthTextures {
  day: Texture;
  night: Texture;
  clouds: Texture;
}

export function createEarth({ day, night, clouds }: EarthTextures) {
  const uniforms = {
    dayMap: { value: day },
    nightMap: { value: night },
    cloudMap: { value: clouds },
    // 1 seen from afar, 0 up close, where clouds would only hide the places.
    cloudiness: { value: 1 },
    sun: { value: new Vector3(1, 0, 0) },
  };
  const group = new Group();
  group.add(
    new Mesh(
      new SphereGeometry(1, 256, 160),
      new ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: SURFACE }),
    ),
    new Mesh(
      new SphereGeometry(1.16, 128, 96),
      new ShaderMaterial({
        uniforms,
        vertexShader: VERTEX,
        fragmentShader: HALO,
        side: BackSide,
        transparent: true,
        depthWrite: false,
        premultipliedAlpha: true,
        blending: CustomBlending,
        blendSrc: OneFactor,
        blendDst: OneMinusSrcAlphaFactor,
      }),
    ),
  );
  return { group, uniforms };
}
