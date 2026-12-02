import { EV, spawnBody, step, type Input } from './step';
import { TICK_RATE } from './tuning';
import { segmentAt, type World } from './world';

/** Five minutes. Longer runs are not ranked. */
export const MAX_TICKS = 5 * 60 * TICK_RATE;

const pack = (i: Input): number =>
  i.mag === 0 ? (i.jump ? 2048 : 0) | (i.dive ? 4096 : 0) : (i.dir & 255) | ((i.mag & 7) << 8) | (i.jump ? 2048 : 0) | (i.dive ? 4096 : 0);

const unpack = (code: number): Input => ({
  dir: code & 255,
  mag: (code >> 8) & 7,
  jump: (code & 2048) !== 0,
  dive: (code & 4096) !== 0,
});

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Run-length encoded inputs as URL-safe text. A 60 s run is usually 1 to 4 KB. */
export function encodeReplay(inputs: readonly Input[]): string {
  const bytes: number[] = [];
  const varint = (n: number) => {
    while (n >= 128) {
      bytes.push((n & 127) | 128);
      n >>>= 7;
    }
    bytes.push(n);
  };
  let i = 0;
  while (i < inputs.length) {
    const code = pack(inputs[i]!);
    let run = 1;
    while (i + run < inputs.length && pack(inputs[i + run]!) === code) run++;
    varint(code);
    varint(run);
    i += run;
  }
  let out = '';
  for (let k = 0; k < bytes.length; k += 3) {
    const n = (bytes[k]! << 16) | ((bytes[k + 1] ?? 0) << 8) | (bytes[k + 2] ?? 0);
    const chars = bytes.length - k >= 3 ? 4 : bytes.length - k + 1;
    for (let c = 0; c < chars; c++) out += B64[(n >> (18 - c * 6)) & 63];
  }
  return out;
}

/** Null on anything malformed or too long. */
export function decodeReplay(text: string): Input[] | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > 200_000) return null;
  const bytes: number[] = [];
  for (let k = 0; k < text.length; k += 4) {
    const chunk = text.slice(k, k + 4);
    let n = 0;
    for (let c = 0; c < 4; c++) {
      const v = c < chunk.length ? B64.indexOf(chunk[c]!) : 0;
      if (v < 0) return null;
      n = (n << 6) | v;
    }
    const count = chunk.length === 4 ? 3 : chunk.length - 1;
    if (count < 1) return null;
    for (let b = 0; b < count; b++) bytes.push((n >> (16 - b * 8)) & 255);
  }
  const inputs: Input[] = [];
  let at = 0;
  const varint = (): number | null => {
    let n = 0;
    for (let shift = 0; shift < 28; shift += 7) {
      if (at >= bytes.length) return null;
      const byte = bytes[at++]!;
      n |= (byte & 127) << shift;
      if (byte < 128) return n;
    }
    return null;
  };
  while (at < bytes.length) {
    const code = varint();
    const run = varint();
    if (code === null || run === null || run < 1 || code >= 8192) return null;
    if (inputs.length + run > MAX_TICKS) return null;
    const input = unpack(code);
    for (let r = 0; r < run; r++) inputs.push(input);
  }
  return inputs.length > 0 ? inputs : null;
}

export interface RunResult {
  finished: boolean;
  ticks: number;
  falls: number;
  hits: number;
}

/** The only judge of a time: replay the inputs from the start. */
export function simulateRun(world: World, inputs: readonly Input[]): RunResult {
  const b = spawnBody(world);
  for (let i = 0; i < inputs.length && b.summitAt < 0; i++) step(world, b, inputs[i]!);
  return { finished: b.summitAt > 0, ticks: b.summitAt, falls: b.falls, hits: b.hits };
}

/** Tick each checkpoint is first reached in a run, for split times. */
export function checkpointTicks(world: World, inputs: readonly Input[]): number[] {
  const b = spawnBody(world);
  const out: number[] = [];
  for (let i = 0; i < inputs.length && b.summitAt < 0; i++) {
    step(world, b, inputs[i]!);
    if (b.events & EV.checkpoint) out[b.checkpoint] = b.tick;
  }
  return out;
}
/** The most dramatic fall of a run, for Fail of the day. */
export interface Fall {
  /** Tick the body dropped out of play. */
  tick: number;
  /** Tick to start a replay from, a moment before the drop. */
  from: number;
  /** Highest point on the course in the moment before the drop, in metres. */
  height: number;
  /** Knocked off by an obstacle rather than a missed jump. */
  knocked: boolean;
  /** Piece the body fell from, by id. */
  piece: string | null;
  /** Higher falls score more; being knocked off adds a little. */
  score: number;
}

const LEAD_TICKS = 2.5 * TICK_RATE;
const KNOCK_TICKS = 1.5 * TICK_RATE;

export function worstFall(world: World, inputs: readonly Input[]): Fall | null {
  const b = spawnBody(world);
  const ys: number[] = [];
  const at: { x: number; z: number }[] = [];
  let lastHit = -Infinity;
  let worst: Fall | null = null;
  for (let i = 0; i < inputs.length && b.summitAt < 0; i++) {
    step(world, b, inputs[i]!);
    ys.push(b.respawn > 0 ? -Infinity : b.y);
    at.push({ x: b.x, z: b.z });
    if (b.events & EV.hit) lastHit = b.tick;
    if (!(b.events & EV.fall)) continue;
    let peak = -Infinity;
    let where = at[at.length - 1]!;
    for (let k = Math.max(0, ys.length - LEAD_TICKS); k < ys.length; k++) {
      if (ys[k]! > peak) {
        peak = ys[k]!;
        where = at[k]!;
      }
    }
    if (!Number.isFinite(peak)) continue;
    const knocked = b.tick - lastHit <= KNOCK_TICKS;
    const score = peak + (knocked ? 4 : 0);
    if (!worst || score > worst.score) {
      worst = {
        tick: b.tick,
        from: Math.max(0, b.tick - LEAD_TICKS),
        height: Math.max(0, Math.round(peak)),
        knocked,
        piece: segmentAt(world, where.x, where.z)?.piece ?? null,
        score,
      };
    }
  }
  return worst;
}
