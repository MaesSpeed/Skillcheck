const SOUND_KEY = 'skillcheck-sound';

/** Pentatonische Frequenzen (Hz) für Felder 0–8 */
const CELL_FREQ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];

let audioCtx = null;
let enabled = readEnabled();

function readEnabled() {
  try {
    const v = localStorage.getItem(SOUND_KEY);
    if (v === '0' || v === 'off') return false;
    if (v === '1' || v === 'on') return true;
  } catch {
    /* ignore */
  }
  return true;
}

export function isSoundEnabled() {
  return enabled;
}

export function setSoundEnabled(on) {
  enabled = !!on;
  try {
    localStorage.setItem(SOUND_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function toggleSoundEnabled() {
  setSoundEnabled(!enabled);
  return enabled;
}

async function ensureContext() {
  if (!enabled) return null;
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    try {
      await audioCtx.resume();
    } catch {
      /* ignore */
    }
  }
  return audioCtx;
}

function playTone(freq, durationSec, type = 'triangle', gainPeak = 0.12) {
  if (!enabled) return;
  void ensureContext().then((ctx) => {
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(gainPeak, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + durationSec + 0.02);
  });
}

export function playSimonCell(cellIndex) {
  const freq = CELL_FREQ[cellIndex] ?? 440;
  playTone(freq, 0.14, 'triangle', 0.11);
}

export function playSimonError() {
  playTone(110, 0.22, 'sine', 0.14);
}

export function speakerIconSvg(muted) {
  if (muted) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z"/>
      <path d="m16 10 4 4m0-4-4 4"/>
    </svg>`;
  }
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <path d="M11 5 6 9H3v6h3l5 4V5z"/>
    <path d="M15.5 8.5a5 5 0 0 1 0 7"/>
    <path d="M18 6a8.5 8.5 0 0 1 0 12"/>
  </svg>`;
}