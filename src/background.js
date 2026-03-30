import * as THREE from 'three';
import { noiseGLSL } from './shaders.js';
import { getScene } from './renderer.js';

let mesh;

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
uniform float uBrightness;
uniform vec2 uResolution;
varying vec2 vUv;

${noiseGLSL}

void main() {
  vec2 uv = vUv;
  float aspect = uResolution.x / uResolution.y;
  vec2 centered = (uv - 0.5) * vec2(aspect, 1.0);

  // ── Slow-moving ink wash layers ──
  float n1 = fbm(vec3(uv * 2.5, uTime * 0.012));
  float n2 = snoise(vec3(uv * 4.0 + 100.0, uTime * 0.008));
  float n3 = snoise(vec3(uv * 1.8 + 50.0, uTime * 0.006));

  // Combine for organic ink flow
  float ink = (n1 * 0.5 + n2 * 0.3 + n3 * 0.2) * 0.5 + 0.5;
  ink = ink * ink;

  // ── Central glow: darker edges, slightly brighter center ──
  float dist = length(centered);
  float centerGlow = exp(-dist * dist * 1.5) * 0.04;

  // ── Subtle vertical smoke wisps ──
  vec2 smokeUV = vec2(centered.x * 2.0, centered.y + uTime * 0.01);
  float smoke = fbm(vec3(smokeUV * 3.0, uTime * 0.015));
  smoke = max(smoke, 0.0) * exp(-dist * 2.0) * 0.03;

  // ── Final luminance ──
  float luminance = (ink * 0.08 + centerGlow + smoke) * uBrightness;

  // Warm tone
  vec3 color = vec3(
    luminance * 1.0,
    luminance * 0.97,
    luminance * 0.90
  );

  gl_FragColor = vec4(color, 1.0);
}
`;

export function createBackground() {
  const geometry = new THREE.PlaneGeometry(6, 4);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBrightness: { value: 1.0 },
      uResolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
    },
    vertexShader,
    fragmentShader,
    depthWrite: false,
  });

  mesh = new THREE.Mesh(geometry, material);
  mesh.position.z = -0.5;
  getScene().add(mesh);
}

export function updateBackground(time, brightness) {
  if (!mesh) return;
  mesh.material.uniforms.uTime.value = time;
  mesh.material.uniforms.uBrightness.value = brightness;
}
