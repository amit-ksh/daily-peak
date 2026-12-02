import { remember } from './net';

// Every sound is synthesised here, so there are no audio files to license or load.

export type Sound = 'jump' | 'land' | 'bounce' | 'hit' | 'checkpoint' | 'summit' | 'tick' | 'go' | 'door' | 'fall' | 'tap' | 'best';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = remember.get('muted') === '1';

export const isMuted = (): boolean => muted;

export function setMuted(value: boolean): void {
  muted = value;
  remember.set('muted', value ? '1' : '0');
  if (master) master.gain.value = value ? 0 : 0.5;
}

/** Audio may only start after a tap. Called from the first pointer or key press. */
export function unlockAudio(): void {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
}

function tone(type: OscillatorType, from: number, to: number, start: number, length: number, volume: number): void {
  if (!ctx || !master) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(master);
  osc.start(start);
  osc.stop(start + length + 0.02);
}

function noise(start: number, length: number, volume: number, cutoff: number): void {
  if (!ctx || !master) return;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(master);
  src.start(start);
}

export function play(sound: Sound): void {
  if (muted || !ctx || document.hidden) return;
  const t = ctx.currentTime;
  switch (sound) {
    case 'jump':
      tone('square', 260, 520, t, 0.11, 0.06);
      break;
    case 'land':
      noise(t, 0.07, 0.25, 600);
      break;
    case 'bounce':
      tone('sine', 180, 820, t, 0.32, 0.22);
      tone('sine', 360, 1200, t + 0.03, 0.2, 0.06);
      break;
    case 'hit':
      tone('triangle', 950, 240, t, 0.2, 0.2);
      noise(t, 0.05, 0.2, 2000);
      break;
    case 'checkpoint':
      tone('sine', 660, 660, t, 0.12, 0.16);
      tone('sine', 990, 990, t + 0.1, 0.18, 0.16);
      break;
    case 'summit':
      [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, t + i * 0.09, 0.22, 0.18));
      break;
    case 'best':
      [784, 988, 1175, 1568].forEach((f, i) => tone('sine', f, f, t + i * 0.07, 0.18, 0.12));
      break;
    case 'tick':
      tone('sine', 440, 440, t, 0.09, 0.14);
      break;
    case 'go':
      tone('sine', 880, 880, t, 0.2, 0.16);
      break;
    case 'door':
      noise(t, 0.18, 0.35, 1400);
      tone('square', 160, 90, t, 0.12, 0.05);
      break;
    case 'fall':
      tone('sine', 520, 110, t, 0.5, 0.14);
      break;
    case 'tap':
      tone('sine', 1100, 900, t, 0.04, 0.06);
      break;
  }
}
