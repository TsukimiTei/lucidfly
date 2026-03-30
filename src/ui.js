// UI Module — Settings panel, timer, brightness, hints

import { setVolume } from './audio.js';

let settingsOpen = false;
let onBrightnessChange = null;
let onTimerChange = null;

export function initUI({ onBrightness, onTimer }) {
  onBrightnessChange = onBrightness;
  onTimerChange = onTimer;

  // Settings toggle
  const toggle = document.getElementById('settings-toggle');
  const panel = document.getElementById('settings-panel');

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsOpen = !settingsOpen;
    panel.classList.toggle('hidden', !settingsOpen);
  });

  // Close panel when clicking outside
  document.addEventListener('click', (e) => {
    if (settingsOpen && !panel.contains(e.target) && e.target !== toggle) {
      settingsOpen = false;
      panel.classList.add('hidden');
    }
  });

  // Volume slider
  const volumeSlider = document.getElementById('volume-slider');
  volumeSlider.addEventListener('input', (e) => {
    setVolume(e.target.value / 100);
  });

  // Brightness slider
  const brightnessSlider = document.getElementById('brightness-slider');
  const overlay = document.getElementById('brightness-overlay');
  brightnessSlider.addEventListener('input', (e) => {
    const val = e.target.value / 100;
    // CSS overlay: darken inversely to brightness
    overlay.style.opacity = 1 - val;
    if (onBrightnessChange) onBrightnessChange(val);
  });

  // Timer buttons
  const timerBtns = document.querySelectorAll('.timer-btn');
  timerBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      timerBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const minutes = parseInt(btn.dataset.minutes, 10);
      if (onTimerChange) onTimerChange(minutes);
    });
  });
}

export function showLoading() {
  document.getElementById('landing').classList.add('fading');
  setTimeout(() => {
    document.getElementById('landing').classList.add('hidden');
    document.getElementById('loading').classList.remove('hidden');
    document.getElementById('loading-text').textContent = '正在酝酿你的梦境';
  }, 1500);
}

export function hideLoading() {
  const loading = document.getElementById('loading');
  loading.style.transition = 'opacity 1.5s ease';
  loading.style.opacity = '0';
  setTimeout(() => {
    loading.classList.add('hidden');
    loading.style.opacity = '';
  }, 1500);
}

export function showImmersive() {
  document.getElementById('settings-toggle').classList.remove('hidden');
  document.getElementById('main-canvas').style.opacity = '1';
}

export function showFirstHint() {
  const key = 'lucidfly_visited';
  if (localStorage.getItem(key)) return;
  localStorage.setItem(key, '1');

  const hint = document.getElementById('first-hint');
  hint.classList.remove('hidden');
  // Auto-hide after animation completes (4s)
  setTimeout(() => {
    hint.classList.add('hidden');
  }, 4200);
}

export function showWakeup(onRestart) {
  const wakeup = document.getElementById('wakeup');
  wakeup.classList.remove('hidden');

  // Hide settings
  document.getElementById('settings-toggle').classList.add('hidden');
  document.getElementById('settings-panel').classList.add('hidden');
  settingsOpen = false;

  const handler = () => {
    wakeup.removeEventListener('click', handler);
    wakeup.classList.add('hidden');
    if (onRestart) onRestart();
  };
  wakeup.addEventListener('click', handler);
}

export function hideWakeup() {
  document.getElementById('wakeup').classList.add('hidden');
}

// ─── Track Info Display ───
let trackFadeTimer = null;

export function showTrackInfo(title, artist) {
  const el = document.getElementById('track-info');
  if (!title) {
    // Track ended — fade out
    el.classList.remove('visible');
    el.classList.add('fading');
    if (trackFadeTimer) clearTimeout(trackFadeTimer);
    trackFadeTimer = setTimeout(() => {
      el.classList.add('hidden');
      el.classList.remove('fading');
    }, 3000);
    return;
  }

  if (trackFadeTimer) clearTimeout(trackFadeTimer);

  document.getElementById('track-title').textContent = title;
  document.getElementById('track-artist').textContent = artist || '';

  el.classList.remove('hidden', 'fading');
  // Trigger reflow for transition
  void el.offsetWidth;
  el.classList.add('visible');

  // Auto-hide after 8 seconds (track info fades away, stays subtle)
  trackFadeTimer = setTimeout(() => {
    el.classList.remove('visible');
    el.classList.add('fading');
    setTimeout(() => {
      el.classList.add('hidden');
      el.classList.remove('fading');
    }, 3000);
  }, 8000);
}
