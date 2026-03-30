// Audio Engine — Web Audio API
// Two layers: nature sounds (programmatic) + music (prerecorded)

let ctx;
let masterGain, natureGain, musicGain;
let isRunning = false;
let windSource = null;
let dropTimer = null;
let cricketTimer = null;
let currentTrackSource = null;
let albumData = null;
let currentIndex = 0;
let musicStarted = false;
let onTrackChangeCb = null;

export async function initAudio() {
  ctx = new AudioContext();

  // Gain chain: source → channel gain → master gain → destination
  masterGain = ctx.createGain();
  masterGain.gain.value = 0;
  masterGain.connect(ctx.destination);

  natureGain = ctx.createGain();
  natureGain.gain.value = 0.6;
  natureGain.connect(masterGain);

  musicGain = ctx.createGain();
  musicGain.gain.value = 0.4;
  musicGain.connect(masterGain);

  isRunning = true;

  // Start nature sounds
  startWind();
  startWaterDrops();
  startCrickets();
}

// ─── Wind: filtered brown noise with LFO ───
function startWind() {
  const bufferSize = ctx.sampleRate * 10; // 10s buffer to mask looping
  const buffer = ctx.createBuffer(2, bufferSize, ctx.sampleRate);

  // Generate brown noise (integrated white noise)
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;

  // Low-pass filter
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 350;
  filter.Q.value = 0.7;

  // LFO modulates filter frequency for wind gusts
  const lfo = ctx.createOscillator();
  lfo.type = 'sine';
  lfo.frequency.value = 0.08;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 150;
  lfo.connect(lfoGain);
  lfoGain.connect(filter.frequency);
  lfo.start();

  // Secondary LFO for volume swell
  const lfo2 = ctx.createOscillator();
  lfo2.type = 'sine';
  lfo2.frequency.value = 0.05;
  const lfo2Gain = ctx.createGain();
  lfo2Gain.gain.value = 0.1;
  lfo2.connect(lfo2Gain);

  const windGain = ctx.createGain();
  windGain.gain.value = 0.25;
  lfo2Gain.connect(windGain.gain);
  lfo2.start();

  noise.connect(filter);
  filter.connect(windGain);
  windGain.connect(natureGain);
  noise.start();

  windSource = { noise, filter, lfo, lfo2, gain: windGain };
}

// ─── Water Drops: random enveloped tones ───
function startWaterDrops() {
  function scheduleNext() {
    const delay = 2000 + Math.random() * 8000;
    dropTimer = setTimeout(() => {
      if (!isRunning) return;
      playDrop();
      scheduleNext();
    }, delay);
  }
  scheduleNext();
}

function playDrop() {
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  // Random pitch in a pleasing range
  const baseFreq = 600 + Math.random() * 2400;
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.4, now + 0.15);
  osc.type = 'sine';

  // Sharp attack, gentle decay
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(0.06 + Math.random() * 0.04, now + 0.003);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2 + Math.random() * 0.3);

  // Bandpass for natural tone
  filter.type = 'bandpass';
  filter.frequency.value = baseFreq;
  filter.Q.value = 8 + Math.random() * 8;

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(natureGain);

  osc.start(now);
  osc.stop(now + 0.6);
}

// ─── Crickets: short high-frequency bursts ───
function startCrickets() {
  function scheduleNext() {
    const delay = 3000 + Math.random() * 12000;
    cricketTimer = setTimeout(() => {
      if (!isRunning) return;
      playCricket();
      scheduleNext();
    }, delay);
  }

  // Delay first cricket
  setTimeout(scheduleNext, 5000);
}

function playCricket() {
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.frequency.value = 3800 + Math.random() * 2500;
  osc.type = 'sine';

  // Chirp pattern: rapid on-off
  const burstCount = 2 + Math.floor(Math.random() * 5);
  const burstInterval = 0.06 + Math.random() * 0.04;
  gain.gain.setValueAtTime(0, now);

  for (let i = 0; i < burstCount; i++) {
    const t = now + i * burstInterval;
    gain.gain.setValueAtTime(0.015 + Math.random() * 0.01, t);
    gain.gain.setValueAtTime(0, t + burstInterval * 0.4);
  }

  osc.connect(gain);
  gain.connect(natureGain);

  osc.start(now);
  osc.stop(now + burstCount * burstInterval + 0.1);
}

// ─── Music Player — Sequential album playback ───
export function setOnTrackChange(cb) {
  onTrackChangeCb = cb;
}

export async function startMusic() {
  if (musicStarted) return;
  musicStarted = true;

  try {
    const resp = await fetch('./audio/tracks.json');
    if (resp.ok) {
      albumData = await resp.json();
    }
  } catch {
    albumData = null;
  }

  if (albumData && albumData.tracks && albumData.tracks.length > 0) {
    currentIndex = 0;
    playTrack(currentIndex);
  }
}

async function playTrack(index) {
  if (!isRunning || !albumData) return;

  const tracks = albumData.tracks;
  if (tracks.length === 0) return;

  // Wrap around for album loop
  const idx = index % tracks.length;
  const track = tracks[idx];

  // Notify UI of track change
  if (onTrackChangeCb) onTrackChangeCb(track.title, albumData.artist);

  try {
    const resp = await fetch('./' + track.file);
    const arrayBuffer = await resp.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);

    if (!isRunning) return;

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;

    const trackGain = ctx.createGain();
    const now = ctx.currentTime;
    const fadeIn = 5;
    const fadeOut = 8;
    const duration = audioBuffer.duration;

    // Fade in
    trackGain.gain.setValueAtTime(0, now);
    trackGain.gain.linearRampToValueAtTime(0.7, now + fadeIn);

    // Fade out before end
    if (duration > fadeIn + fadeOut + 2) {
      trackGain.gain.setValueAtTime(0.7, now + duration - fadeOut);
      trackGain.gain.linearRampToValueAtTime(0, now + duration);
    }

    source.connect(trackGain);
    trackGain.connect(musicGain);
    source.start();

    currentTrackSource = { source, gain: trackGain };

    // When track ends → silence → next track sequentially
    source.onended = () => {
      currentTrackSource = null;
      if (onTrackChangeCb) onTrackChangeCb(null, null);
      if (!isRunning) return;

      currentIndex = idx + 1;
      // Silence between tracks: 15-45s (async album has natural pauses)
      const silenceDuration = 15000 + Math.random() * 30000;
      setTimeout(() => playTrack(currentIndex), silenceDuration);
    };
  } catch (e) {
    console.warn('Failed to load track:', track.file, e);
    // Skip to next track after delay
    currentIndex = idx + 1;
    setTimeout(() => playTrack(currentIndex), 5000);
  }
}

// ─── Controls ───
export function fadeInAudio(duration = 5) {
  if (!masterGain || !ctx) return;
  masterGain.gain.cancelScheduledValues(ctx.currentTime);
  masterGain.gain.setValueAtTime(masterGain.gain.value, ctx.currentTime);
  masterGain.gain.linearRampToValueAtTime(1.0, ctx.currentTime + duration);
}

export function fadeOutAudio(duration = 10) {
  if (!masterGain || !ctx) return;
  masterGain.gain.cancelScheduledValues(ctx.currentTime);
  masterGain.gain.setValueAtTime(masterGain.gain.value, ctx.currentTime);
  masterGain.gain.linearRampToValueAtTime(0.0, ctx.currentTime + duration);
}

export function setVolume(value) {
  // value: 0 to 1
  if (masterGain && ctx) {
    masterGain.gain.cancelScheduledValues(ctx.currentTime);
    masterGain.gain.setValueAtTime(value, ctx.currentTime);
  }
}

export function destroyAudio() {
  isRunning = false;
  if (dropTimer) clearTimeout(dropTimer);
  if (cricketTimer) clearTimeout(cricketTimer);
  if (currentTrackSource) {
    try { currentTrackSource.source.stop(); } catch {}
  }
  if (windSource) {
    try {
      windSource.noise.stop();
      windSource.lfo.stop();
      windSource.lfo2.stop();
    } catch {}
  }
  if (ctx) {
    ctx.close();
  }
}

export function suspendAudio() {
  // Keep audio playing (for tab switch — audio continues)
}

export function resumeAudio() {
  if (ctx && ctx.state === 'suspended') {
    ctx.resume();
  }
}
