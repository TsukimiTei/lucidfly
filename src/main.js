// ═══════════════════════════════════════════
// LucidFly — 庄周梦蝶 · Main Entry
// ═══════════════════════════════════════════

import './style.css';
import { initRenderer, render, onResize } from './renderer.js';
import { createBackground, updateBackground } from './background.js';
import { createButterfly, updateButterfly, setButterflyOpacity, onButterflyResize } from './butterfly.js';
import { createParticles, updateParticles, setParticlesOpacity, onParticlesResize, updateParticlePhysics } from './particles.js';
import { initAudio, fadeInAudio, fadeOutAudio, startMusic, setOnTrackChange, resumeAudio } from './audio.js';
import { initUI, showLoading, hideLoading, showImmersive, showFirstHint, showWakeup, showTrackInfo } from './ui.js';

// ─── State ───
const state = {
  phase: 'landing', // landing | loading | immersive | fading | faded
  dissolve: 0,
  cyclePhase: 0,
  cycleDuration: 45,
  cycleStartTime: 0,
  brightness: 1.0,
  volume: 0.7,
  timerMinutes: 0,
  timerStartTime: 0,
  animationId: null,
  fadeInStart: 0,
};

// ─── Dissolve cycle ───
function newCycleDuration() {
  return 15 + Math.random() * 75; // 15-90s
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function computeDissolve(cyclePhase) {
  // Phase distribution:
  // 0.0–0.15: fully formed (rest)
  // 0.15–0.45: dissolving
  // 0.45–0.55: fully dissolved (drift)
  // 0.55–0.85: reforming
  // 0.85–1.0: fully formed (rest)
  const p = cyclePhase;
  if (p < 0.15) return 0;
  if (p < 0.45) return smoothstep(0.15, 0.45, p);
  if (p < 0.55) return 1;
  if (p < 0.85) return 1 - smoothstep(0.55, 0.85, p);
  return 0;
}

// ─── Enter dream flow ───
async function enterDream() {
  if (state.phase !== 'landing') return;
  state.phase = 'loading';

  showLoading();

  // Wait for landing fade-out
  await sleep(1600);

  try {
    // Initialize audio (user gesture → AudioContext)
    await initAudio();

    // Initialize 3D scene
    const canvas = document.getElementById('main-canvas');
    initRenderer(canvas);
    createBackground();
    createButterfly();
    createParticles();

    // Force first render (shader compilation)
    render();

    // Brief loading pause for atmosphere
    await sleep(2000);

    // Transition to immersive
    state.phase = 'immersive';
    state.cycleStartTime = performance.now() * 0.001;
    state.cycleDuration = newCycleDuration();
    state.fadeInStart = performance.now() * 0.001;

    hideLoading();
    showImmersive();

    // Start animation loop
    animate();

    // Audio: nature sounds fade in first
    fadeInAudio(5);

    // Music enters after 15-20s
    setOnTrackChange((title, artist) => showTrackInfo(title, artist));
    const musicDelay = 15000 + Math.random() * 5000;
    setTimeout(() => startMusic(), musicDelay);

    // First-visit hint
    setTimeout(() => showFirstHint(), 5000);

    // Start timer if set
    if (state.timerMinutes > 0) {
      state.timerStartTime = performance.now() * 0.001;
    }
  } catch (err) {
    console.error('Initialization failed:', err);
    // Fallback: show landing again
    state.phase = 'landing';
    document.getElementById('landing').classList.remove('hidden', 'fading');
  }
}

// ─── Animation loop ───
function animate() {
  if (state.phase === 'faded') return;
  state.animationId = requestAnimationFrame(animate);

  const time = performance.now() * 0.001;

  // Butterfly fade-in (3-5s after entering immersive)
  const fadeInDuration = 4;
  const fadeInElapsed = time - state.fadeInStart;
  const fadeInProgress = Math.min(fadeInElapsed / fadeInDuration, 1);
  const opacity = smoothstep(0, 1, fadeInProgress);
  setButterflyOpacity(opacity);
  setParticlesOpacity(opacity);

  // Dissolve cycle
  const cycleElapsed = time - state.cycleStartTime;
  state.cyclePhase = cycleElapsed / state.cycleDuration;

  if (state.cyclePhase >= 1) {
    state.cycleStartTime = time;
    state.cycleDuration = newCycleDuration();
    state.cyclePhase = 0;
  }

  state.dissolve = computeDissolve(state.cyclePhase);

  // Update visuals
  updateBackground(time, state.brightness);
  updateButterfly(time, state.dissolve, state.brightness);
  updateParticles(time, state.dissolve);

  // Persistent fluid physics (mouse interaction with momentum)
  updateParticlePhysics(mouse.x, mouse.y, mouse.vx, mouse.vy);

  // Render
  render();

  // Check timer
  checkTimer(time);
}

// ─── Timer ───
function checkTimer(time) {
  if (state.timerMinutes <= 0 || state.phase !== 'immersive') return;

  const elapsedMin = (time - state.timerStartTime) / 60;
  if (elapsedMin >= state.timerMinutes) {
    beginFadeOut();
  }
}

function beginFadeOut() {
  if (state.phase !== 'immersive') return;
  state.phase = 'fading';

  // Audio fade out
  fadeOutAudio(10);

  // Visual fade out
  const fadeStart = performance.now();
  const fadeDuration = 10000;

  function fadeStep() {
    const progress = Math.min((performance.now() - fadeStart) / fadeDuration, 1);
    state.brightness = 1 - progress;
    updateBackground(performance.now() * 0.001, state.brightness);
    updateButterfly(performance.now() * 0.001, state.dissolve, state.brightness);

    if (progress < 1) {
      requestAnimationFrame(fadeStep);
    } else {
      // Fully faded
      if (state.animationId) cancelAnimationFrame(state.animationId);
      state.phase = 'faded';
      showWakeup(restartExperience);
    }
  }
  fadeStep();
}

// ─── Restart ───
function restartExperience() {
  state.phase = 'immersive';
  state.brightness = 1.0;
  state.timerMinutes = 0;
  state.fadeInStart = performance.now() * 0.001;
  state.cycleStartTime = performance.now() * 0.001;
  state.cycleDuration = newCycleDuration();

  // Reset UI controls
  document.getElementById('brightness-overlay').style.opacity = '0';
  document.getElementById('brightness-slider').value = '100';
  document.getElementById('volume-slider').value = '70';

  // Reset timer buttons
  document.querySelectorAll('.timer-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.minutes === '0');
  });

  showImmersive();
  resumeAudio();
  fadeInAudio(3);
  animate();
}

// ─── Helpers ───
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ─── Event listeners ───
document.getElementById('enter-btn').addEventListener('click', enterDream);

// UI callbacks
initUI({
  onBrightness(val) {
    state.brightness = val;
  },
  onTimer(minutes) {
    state.timerMinutes = minutes;
    if (minutes > 0) {
      state.timerStartTime = performance.now() * 0.001;
    }
  },
});

// Resize
window.addEventListener('resize', () => {
  const size = onResize();
  if (size) {
    onButterflyResize(size.width, size.height);
    onParticlesResize(size.width, size.height);
  }
});

// Mouse / touch → world coordinates + velocity (persistent state)
const mouse = { x: 0, y: 0, vx: 0, vy: 0, prevX: 0, prevY: 0, prevTime: 0, active: false };

function screenToWorld(clientX, clientY) {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const aspect = w / h;
  return {
    x: ((clientX / w) * 2 - 1) * aspect,
    y: -((clientY / h) * 2 - 1),
  };
}

function handlePointer(clientX, clientY) {
  const now = performance.now();
  const dt = Math.max((now - mouse.prevTime) / 1000, 0.001);
  const { x, y } = screenToWorld(clientX, clientY);

  if (mouse.active) {
    const rawVx = (x - mouse.prevX) / dt;
    const rawVy = (y - mouse.prevY) / dt;
    // Smooth velocity (lerp with previous)
    mouse.vx = mouse.vx * 0.6 + rawVx * 0.4;
    mouse.vy = mouse.vy * 0.6 + rawVy * 0.4;
    // Clamp max speed
    const speed = Math.sqrt(mouse.vx * mouse.vx + mouse.vy * mouse.vy);
    if (speed > 6) {
      mouse.vx *= 6 / speed;
      mouse.vy *= 6 / speed;
    }
  }

  mouse.x = x;
  mouse.y = y;
  mouse.prevX = x;
  mouse.prevY = y;
  mouse.prevTime = now;
  mouse.active = true;
}

window.addEventListener('mousemove', (e) => handlePointer(e.clientX, e.clientY));
window.addEventListener('mouseleave', () => { mouse.active = false; mouse.vx = 0; mouse.vy = 0; });
window.addEventListener('touchmove', (e) => {
  const t = e.touches[0];
  if (t) handlePointer(t.clientX, t.clientY);
}, { passive: true });
window.addEventListener('touchend', () => { mouse.active = false; mouse.vx = 0; mouse.vy = 0; });

// Tab visibility — pause rendering, keep audio
document.addEventListener('visibilitychange', () => {
  if (state.phase !== 'immersive') return;

  if (document.hidden) {
    if (state.animationId) {
      cancelAnimationFrame(state.animationId);
      state.animationId = null;
    }
  } else {
    resumeAudio();
    // Adjust timing so cycle continues smoothly
    if (!state.animationId) {
      animate();
    }
  }
});
