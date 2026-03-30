import * as THREE from 'three';
import { noiseGLSL } from './shaders.js';
import { getScene } from './renderer.js';

let points;
let resolutionUniform;
const PARTICLE_COUNT = 10000;

// ═══ CPU-side persistent physics ═══
let offsets;       // Float32Array – accumulated displacement
let velocities;    // Float32Array – per-particle velocity
let worldTargets;  // Float32Array – precomputed world positions
let offsetAttr;    // BufferAttribute ref for GPU upload

// CPU-side butterfly shape test for particle placement (SDF coordinate space)
function isInsideButterfly(x, y) {
  const ax = Math.abs(x);
  const fwX = (ax - 0.2) * Math.cos(0.25) + (y - 0.08) * Math.sin(0.25);
  const fwY = -(ax - 0.2) * Math.sin(0.25) + (y - 0.08) * Math.cos(0.25);
  const fw = (fwX / 0.26) ** 2 + (fwY / 0.17) ** 2;
  const tX = (ax - 0.36) * Math.cos(0.55) + (y - 0.22) * Math.sin(0.55);
  const tY = -(ax - 0.36) * Math.sin(0.55) + (y - 0.22) * Math.cos(0.55);
  const tip = (tX / 0.11) ** 2 + (tY / 0.055) ** 2;
  const hwX = (ax - 0.15) * Math.cos(-0.18) + (y + 0.1) * Math.sin(-0.18);
  const hwY = -(ax - 0.15) * Math.sin(-0.18) + (y + 0.1) * Math.cos(-0.18);
  const hw = (hwX / 0.19) ** 2 + (hwY / 0.14) ** 2;
  const tlX = (ax - 0.2) * Math.cos(-0.55) + (y + 0.22) * Math.sin(-0.55);
  const tlY = -(ax - 0.2) * Math.sin(-0.55) + (y + 0.22) * Math.cos(-0.55);
  const tail = (tlX / 0.07) ** 2 + (tlY / 0.04) ** 2;
  const body = (x / 0.022) ** 2 + (y / 0.21) ** 2;
  return fw < 1 || tip < 1 || hw < 1 || tail < 1 || body < 1;
}

function generateButterflyParticles() {
  const positions = new Float32Array(PARTICLE_COUNT * 3);
  const targets = new Float32Array(PARTICLE_COUNT * 3);
  const randoms = new Float32Array(PARTICLE_COUNT * 3);
  const sizes = new Float32Array(PARTICLE_COUNT);

  let placed = 0;
  let attempts = 0;
  const maxAttempts = PARTICLE_COUNT * 50;

  while (placed < PARTICLE_COUNT && attempts < maxAttempts) {
    attempts++;
    const x = (Math.random() - 0.5) * 1.0;
    const y = (Math.random() - 0.5) * 0.8;
    if (isInsideButterfly(x, y)) {
      const i = placed;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = 0;
      targets[i * 3] = x;
      targets[i * 3 + 1] = y;
      targets[i * 3 + 2] = 0;
      const angle = Math.random() * Math.PI * 2;
      const dist = 0.3 + Math.random() * 0.7;
      randoms[i * 3] = Math.cos(angle) * dist;
      randoms[i * 3 + 1] = Math.sin(angle) * dist;
      randoms[i * 3 + 2] = (Math.random() - 0.5) * 0.15;
      sizes[i] = 1.0 + Math.random() * 2.5;
      placed++;
    }
  }
  while (placed < PARTICLE_COUNT) {
    const i = placed;
    const angle = Math.random() * Math.PI * 2;
    const r = Math.random() * 0.15;
    positions[i * 3] = Math.cos(angle) * r;
    positions[i * 3 + 1] = Math.sin(angle) * r;
    positions[i * 3 + 2] = 0;
    targets[i * 3] = positions[i * 3];
    targets[i * 3 + 1] = positions[i * 3 + 1];
    targets[i * 3 + 2] = 0;
    randoms[i * 3] = (Math.random() - 0.5) * 1.4;
    randoms[i * 3 + 1] = (Math.random() - 0.5) * 1.4;
    randoms[i * 3 + 2] = (Math.random() - 0.5) * 0.15;
    sizes[i] = 1.0 + Math.random() * 2.0;
    placed++;
  }
  return { positions, targets, randoms, sizes };
}

// Precompute world-space rest positions from SDF coords
function computeWorldTargets() {
  if (!points) return;
  const aspect = window.innerWidth / window.innerHeight;
  const scale = 2.0;
  const tgt = points.geometry.getAttribute('aTarget').array;
  for (let i = 0; i < PARTICLE_COUNT; i++) {
    worldTargets[i * 3] = tgt[i * 3] * 4.0 / (aspect * scale);
    worldTargets[i * 3 + 1] = tgt[i * 3 + 1] * 4.0 / scale;
    worldTargets[i * 3 + 2] = 0;
  }
}

// ═══════════════════════════════════════════
//  Vertex Shader — flow + scatter + offset
// ═══════════════════════════════════════════
const particleVertexShader = /* glsl */ `
attribute vec3 aTarget;
attribute vec3 aRandom;
attribute float aSize;
attribute vec3 aOffset;

uniform float uDissolve;
uniform float uTime;
uniform float uPixelRatio;
uniform float uOpacity;
uniform vec2 uResolution;

varying float vAlpha;
varying float vDissolve;

${noiseGLSL}

void main() {
  float aspect = uResolution.x / uResolution.y;
  float scale = 2.0;

  vec3 worldTarget = vec3(
    aTarget.x * 4.0 / (aspect * scale),
    aTarget.y * 4.0 / scale,
    0.0
  );

  // ── Circulation + drift (always active) ──
  vec2 toCenter = worldTarget.xy;
  float r = max(length(toCenter), 0.001);
  vec2 tang = vec2(-toCenter.y, toCenter.x) / r;
  float circSpeed = 0.012 * (1.0 + 0.6 * sin(uTime * 0.12 + aRandom.z * 6.28));
  circSpeed *= smoothstep(0.6, 0.05, r);

  float driftX = snoise(vec3(aRandom.xy * 3.0 + worldTarget.xy * 2.0, uTime * 0.2 + aRandom.x * 10.0)) * 0.012;
  float driftY = snoise(vec3(aRandom.yx * 3.0 + worldTarget.yx * 2.0 + 50.0, uTime * 0.18 + aRandom.y * 10.0)) * 0.012;
  float zBreath = sin(uTime * 0.25 + aRandom.x * 12.0 + r * 5.0) * 0.006;

  vec3 flowOffset = vec3(tang.x * circSpeed + driftX, tang.y * circSpeed + driftY, zBreath);

  // ── Dissolve scatter ──
  float t = smoothstep(0.05, 0.6, uDissolve);
  vec3 scattered = worldTarget + aRandom * (1.0 + 0.2 * sin(uTime * 0.2 + aRandom.x * 5.0));
  vec3 homePos = worldTarget + flowOffset;
  vec3 scatterPos = scattered + flowOffset * 0.4;
  vec3 pos = mix(homePos, scatterPos, t);

  float turb = t * 0.05;
  pos.x += sin(uTime * 0.4 + aRandom.y * 8.0) * turb;
  pos.y += cos(uTime * 0.3 + aRandom.x * 7.0) * turb;
  pos.z += sin(uTime * 0.2 + aRandom.z * 6.0) * turb * 0.5;

  // ── Apply CPU-computed persistent mouse offset ──
  pos += aOffset;

  // ── Alpha + flickering ──
  float baseAlpha = 0.4;
  float flicker = sin(uTime * 1.5 + aRandom.x * 50.0) * 0.12
                + sin(uTime * 0.7 + aRandom.y * 30.0) * 0.08;
  float scatterBoost = smoothstep(0.0, 0.3, uDissolve) * smoothstep(1.0, 0.7, uDissolve) * 0.3;
  vAlpha = clamp(baseAlpha + flicker + scatterBoost, 0.05, 0.85) * uOpacity;
  vDissolve = uDissolve;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float sizeMult = mix(1.8, 1.2, t);
  gl_PointSize = aSize * sizeMult * uPixelRatio * (1.5 / max(-mvPosition.z, 0.1));
}
`;

const particleFragmentShader = /* glsl */ `
precision highp float;
varying float vAlpha;
varying float vDissolve;

void main() {
  float d = length(gl_PointCoord - 0.5);
  float edgeSoft = mix(0.4, 0.5, vDissolve);
  float alpha = 1.0 - smoothstep(0.1, edgeSoft, d);
  alpha *= vAlpha;
  if (alpha < 0.001) discard;
  float core = 1.0 - smoothstep(0.0, 0.25, d);
  vec3 color = mix(vec3(0.82, 0.80, 0.74), vec3(0.95, 0.93, 0.88), core * 0.5);
  gl_FragColor = vec4(color, alpha);
}
`;

// ═══════════════════════════════════════════
//  Public API
// ═══════════════════════════════════════════
export function createParticles() {
  const { positions, targets, randoms, sizes } = generateButterflyParticles();
  resolutionUniform = new THREE.Vector2(window.innerWidth, window.innerHeight);

  // Init CPU physics arrays
  const n3 = PARTICLE_COUNT * 3;
  offsets = new Float32Array(n3);     // all zero initially
  velocities = new Float32Array(n3);  // all zero initially
  worldTargets = new Float32Array(n3);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aTarget', new THREE.BufferAttribute(targets, 3));
  geometry.setAttribute('aRandom', new THREE.BufferAttribute(randoms, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  // Dynamic offset attribute — updated from CPU each frame
  offsetAttr = new THREE.BufferAttribute(offsets, 3);
  offsetAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aOffset', offsetAttr);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uDissolve: { value: 0 },
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio, 2) },
      uOpacity: { value: 0.0 },
      uResolution: { value: resolutionUniform },
    },
    vertexShader: particleVertexShader,
    fragmentShader: particleFragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  points = new THREE.Points(geometry, material);
  points.position.z = 0.01;
  getScene().add(points);

  computeWorldTargets();
}

export function updateParticles(time, dissolve) {
  if (!points) return;
  points.material.uniforms.uTime.value = time;
  points.material.uniforms.uDissolve.value = dissolve;
}

export function setParticlesOpacity(opacity) {
  if (!points) return;
  points.material.uniforms.uOpacity.value = opacity;
}

export function onParticlesResize(w, h) {
  if (resolutionUniform) resolutionUniform.set(w, h);
  computeWorldTargets();
}

// ═══════════════════════════════════════════
//  CPU physics: persistent fluid interaction
//  Called every frame from main.js
// ═══════════════════════════════════════════
export function updateParticlePhysics(mouseX, mouseY, mouseVX, mouseVY) {
  if (!offsets) return;

  const mouseSpeed = Math.sqrt(mouseVX * mouseVX + mouseVY * mouseVY);
  const mouseActive = mouseSpeed > 0.01;

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const ix = i * 3, iy = ix + 1, iz = ix + 2;

    // ── Mouse forces ──
    if (mouseActive) {
      // Approximate world position = rest + offset
      const px = worldTargets[ix] + offsets[ix];
      const py = worldTargets[iy] + offsets[iy];

      const dx = px - mouseX;
      const dy = py - mouseY;
      const distSq = dx * dx + dy * dy;

      if (distSq < 0.09) { // radius 0.3
        const dist = Math.sqrt(distSq);
        const influence = Math.exp(-distSq * 80);

        // Carry: drag particles along mouse direction
        velocities[ix] += mouseVX * influence * 0.004;
        velocities[iy] += mouseVY * influence * 0.004;

        // Swirl: tangential curl around cursor path
        const invD = 1 / Math.max(dist, 0.001);
        const dirX = dx * invD;
        const dirY = dy * invD;
        const tanX = -dirY, tanY = dirX;
        const dot = tanX * mouseVX + tanY * mouseVY;
        const sign = dot > 0 ? 1 : -1;
        velocities[ix] += tanX * sign * influence * mouseSpeed * 0.002;
        velocities[iy] += tanY * sign * influence * mouseSpeed * 0.002;
      }
    }

    // ── Spring return (very gentle — ink settles slowly) ──
    velocities[ix] -= offsets[ix] * 0.008;
    velocities[iy] -= offsets[iy] * 0.008;
    velocities[iz] -= offsets[iz] * 0.006;

    // ── Damping (high persistence = ink-in-water feel) ──
    velocities[ix] *= 0.985;
    velocities[iy] *= 0.985;
    velocities[iz] *= 0.985;

    // ── Integrate ──
    offsets[ix] += velocities[ix];
    offsets[iy] += velocities[iy];
    offsets[iz] += velocities[iz];
  }

  // Upload to GPU
  offsetAttr.needsUpdate = true;
}
