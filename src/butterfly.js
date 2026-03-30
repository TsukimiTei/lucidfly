import * as THREE from 'three';
import { noiseGLSL, sdfUtilsGLSL } from './shaders.js';
import { getScene } from './renderer.js';

let mesh;
let resolutionUniform;

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uDissolve;
uniform float uBrightness;
uniform float uOpacity;
uniform vec2 uResolution;
varying vec2 vUv;

${noiseGLSL}
${sdfUtilsGLSL}

// ── Detailed butterfly SDF with organic distortion ──
float butterflyDist(vec2 uv, float time) {
  vec2 p = uv;
  vec2 q = vec2(abs(p.x), p.y);
  float flutter = sin(time * 0.6) * 0.02;

  // ─ Forewing: complex multi-lobe shape ─
  vec2 fw1 = rotate2D(q - vec2(0.16, 0.06), -0.22 + flutter);
  float forewing = sdEllipse(fw1, vec2(0.24, 0.16));

  // Pointed tip
  vec2 fw2 = rotate2D(q - vec2(0.34, 0.2), -0.55 + flutter);
  float fwTip = sdEllipse(fw2, vec2(0.1, 0.04));
  forewing = smin(forewing, fwTip, 0.05);

  // Upper curve for fuller wing top
  vec2 fw3 = rotate2D(q - vec2(0.24, 0.2), -0.35 + flutter);
  float fwUpper = sdEllipse(fw3, vec2(0.14, 0.07));
  forewing = smin(forewing, fwUpper, 0.06);

  // ─ Hindwing: rounder with tail points ─
  vec2 hw1 = rotate2D(q - vec2(0.13, -0.09), 0.15 - flutter * 0.5);
  float hindwing = sdEllipse(hw1, vec2(0.18, 0.13));

  // Primary tail
  vec2 hw2 = rotate2D(q - vec2(0.16, -0.2), 0.45);
  float tail1 = sdEllipse(hw2, vec2(0.07, 0.035));
  hindwing = smin(hindwing, tail1, 0.04);

  // Secondary tail (inner)
  vec2 hw3 = rotate2D(q - vec2(0.06, -0.23), 0.8);
  float tail2 = sdEllipse(hw3, vec2(0.05, 0.025));
  hindwing = smin(hindwing, tail2, 0.035);

  // ─ Body ─
  float body = sdEllipse(p, vec2(0.016, 0.19));
  float head = length(p - vec2(0.0, 0.22)) - 0.018;

  // ─ Combine ─
  float wings = smin(forewing, hindwing, 0.08);
  float d = smin(wings, body, 0.025);
  d = smin(d, head, 0.015);

  // ─ Heavy multi-octave noise for jagged organic edges ─
  d += snoise(vec3(uv * 5.0, time * 0.06)) * 0.04;
  d += snoise(vec3(uv * 11.0, time * 0.08)) * 0.025;
  d += snoise(vec3(uv * 23.0, time * 0.05)) * 0.015;
  d += snoise(vec3(uv * 45.0, time * 0.03)) * 0.008;

  return d;
}

void main() {
  vec2 uv = vUv - 0.5;
  float aspect = uResolution.x / uResolution.y;
  uv.x *= aspect;
  uv *= 2.0;

  float time = uTime;
  float d = butterflyDist(uv, time);

  // ════════════════════════════════════════
  //  Radial light rays (wing veins / emanation)
  // ════════════════════════════════════════
  vec2 bodyCenter = vec2(0.0, 0.02);
  float angle = atan(uv.y - bodyCenter.y, uv.x - bodyCenter.x);
  float dist = length(uv - bodyCenter);

  // Noise-perturbed rays at multiple frequencies
  float rn1 = snoise(vec3(uv * 2.0, time * 0.04)) * 1.5;
  float rn2 = snoise(vec3(uv * 3.5, time * 0.06)) * 1.0;

  float rays = 0.0;
  rays += pow(abs(sin(angle * 8.0 + rn1)), 5.0) * 0.35;
  rays += pow(abs(sin(angle * 18.0 + rn2)), 7.0) * 0.25;
  rays += pow(abs(sin(angle * 30.0 + rn1 * 0.7)), 9.0) * 0.15;

  // Rays attenuate with distance from body
  rays *= exp(-dist * 2.0);

  // ════════════════════════════════════════
  //  Glow layers (multi-scale softness)
  // ════════════════════════════════════════
  // Hard interior mask
  float hardMask = 1.0 - smoothstep(-0.015, 0.005, d);

  // Soft edge glow (extends slightly beyond)
  float softMask = 1.0 - smoothstep(-0.01, 0.1, d);

  // Wide atmospheric glow
  float atmoMask = 1.0 - smoothstep(-0.01, 0.35, d);

  // ════════════════════════════════════════
  //  Inner luminance & depth
  // ════════════════════════════════════════
  // Bright body center
  float innerGlow = exp(-dist * 5.0);

  // Dark patches for depth (like wing markings)
  float dark1 = snoise(vec3(uv * 4.5, time * 0.02));
  dark1 = smoothstep(-0.2, 0.5, dark1) * 0.25;

  float dark2 = snoise(vec3(uv * 10.0, time * 0.03));
  dark2 = smoothstep(0.1, 0.6, dark2) * 0.12;

  // Edge darkening (vignette within wings)
  float edgeDarken = smoothstep(-0.15, -0.01, d) * 0.15;

  // ════════════════════════════════════════
  //  Compose as subtle glow underlayer
  //  (particles are the primary visual)
  // ════════════════════════════════════════
  float lum = 0.0;

  // Subdued interior glow with rays (backdrop for particles)
  lum += hardMask * (0.25 + rays * 0.3 + innerGlow * 0.3 - dark1 * 0.6 - dark2 * 0.5);

  // Soft halo extends beyond particle boundary
  lum += (softMask - hardMask * 0.3) * 0.12;

  // Wide atmospheric wash
  lum += atmoMask * 0.06;

  // ════════════════════════════════════════
  //  Smoke / mist tendrils
  // ════════════════════════════════════════
  float eDist = max(d, 0.0);

  // Upward drift smoke
  vec2 sUV1 = uv + vec2(0.0, -time * 0.02);
  float smoke1 = fbm(vec3(sUV1 * 3.0, time * 0.04));
  smoke1 = max(smoke1, 0.0) * exp(-eDist * 5.0) * 0.22;

  // Sideways wisps
  vec2 sUV2 = uv + vec2(sin(time * 0.03) * 0.12, -time * 0.035);
  float smoke2 = snoise(vec3(sUV2 * 5.0, time * 0.05));
  smoke2 = max(smoke2, 0.0) * exp(-eDist * 3.5) * 0.14;

  // Fine tendrils
  float smoke3 = snoise(vec3(uv * 9.0 + time * 0.01, time * 0.07));
  smoke3 = max(smoke3, 0.0) * exp(-eDist * 8.0) * 0.1;

  // Downward ink drip effect
  vec2 dripUV = vec2(uv.x * 3.0, uv.y + time * 0.015);
  float drip = snoise(vec3(dripUV * 4.0, time * 0.03));
  drip = max(drip, 0.0) * exp(-eDist * 4.0) * smoothstep(0.0, -0.3, uv.y) * 0.12;

  lum += smoke1 + smoke2 + smoke3 + drip;

  // ════════════════════════════════════════
  //  Dissolve
  // ════════════════════════════════════════
  float dissolveN = snoise(vec3(uv * 3.0, time * 0.15));
  float dissolveMask = smoothstep(
    uDissolve * 2.2 - 1.0,
    uDissolve * 2.2 - 0.4,
    dissolveN
  );
  lum *= dissolveMask;

  // Clamp & apply opacity
  lum = clamp(lum, 0.0, 1.0) * uOpacity;

  // ════════════════════════════════════════
  //  Color output
  // ════════════════════════════════════════
  // Warm white with subtle variation
  float cn = snoise(vec3(uv * 4.0, time * 0.02)) * 0.02;
  vec3 color = vec3(
    0.95 + cn,
    0.92 + cn * 0.8,
    0.86 + cn * 0.5
  ) * uBrightness;

  gl_FragColor = vec4(color * lum, lum);
}
`;

export function createButterfly() {
  resolutionUniform = new THREE.Vector2(window.innerWidth, window.innerHeight);

  const geometry = new THREE.PlaneGeometry(4, 4);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uDissolve: { value: 0 },
      uBrightness: { value: 1.0 },
      uOpacity: { value: 0.0 },
      uResolution: { value: resolutionUniform },
    },
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
  });

  mesh = new THREE.Mesh(geometry, material);
  mesh.position.z = 0;
  getScene().add(mesh);
}

export function updateButterfly(time, dissolve, brightness) {
  if (!mesh) return;
  const u = mesh.material.uniforms;
  u.uTime.value = time;
  u.uDissolve.value = dissolve;
  u.uBrightness.value = brightness;
}

export function setButterflyOpacity(opacity) {
  if (!mesh) return;
  mesh.material.uniforms.uOpacity.value = opacity;
}

export function onButterflyResize(w, h) {
  if (resolutionUniform) {
    resolutionUniform.set(w, h);
  }
}
