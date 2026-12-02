import { fcos, fsin, TAU } from './math';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

/** What a surface is for. The renderer colours by role; the simulation reads the flags. */
export type Role = 'floor' | 'mover' | 'danger' | 'bounce' | 'summit' | 'pole' | 'belt' | 'tile' | 'door' | 'wall';

export interface Mover {
  /** Offset at full swing (the axis already scaled by the amplitude). */
  axis: V3;
  /** Ticks for one full back-and-forth. */
  period: number;
  /** Radians. */
  phase: number;
}

export interface Box {
  /** Centre at rest, and half sizes. Boxes are axis-aligned. */
  c: V3;
  h: V3;
  role: Role;
  move?: Mover;
  /** Upward speed given on landing. */
  bounce?: number;
  /** Touching the side knocks the player over (hammers, pushers). */
  knock?: boolean;
  /** Carries anyone standing on it, metres per second. */
  belt?: { x: number; z: number };
  /** Drops away a moment after it is first stood on, then comes back. */
  fall?: boolean;
  /** A door: 'fake' ones burst open when run into, 'solid' ones do not. */
  door?: 'fake' | 'solid';
  /** Less grip. */
  slip?: boolean;
  /** Drawing hint only; the simulation ignores it. */
  deco?: 'hammer' | 'fan';
}

/** A bar spinning round a vertical pole. Touching it knocks the player along its swing. */
export interface Sweeper {
  x: number;
  z: number;
  /** Height band of the bar. */
  y0: number;
  y1: number;
  length: number;
  /** Radians per tick. Negative spins the other way. */
  speed: number;
  phase: number;
  /** Two arms through the pole instead of one. */
  double: boolean;
}

export interface Zone {
  c: V3;
  h: V3;
}

export interface Checkpoint extends Zone {
  spawn: V3;
  /** Course heading at this checkpoint (0-3), so a respawn faces forward. */
  heading: number;
}

/** Gusts that push sideways inside a zone, on for part of each cycle. */
export interface Wind extends Zone {
  x: number;
  z: number;
  period: number;
  phase: number;
  /** Share of the cycle the gust blows, 0 to 1. */
  duty: number;
}

/** A stretch of course and the way it runs, for the camera and the course strip. */
export interface Segment extends Zone {
  heading: number;
  piece: string;
}

export interface World {
  boxes: Box[];
  sweepers: Sweeper[];
  winds: Wind[];
  checkpoints: Checkpoint[];
  segments: Segment[];
  /** Points a test bot can follow. Not used by the simulation. */
  route: V3[];
  summit: Zone;
  spawn: V3;
  /** Falling this far below the last spawn point counts as falling off. */
  fallDepth: number;
  /** Total par in ticks, for medals. */
  par: number;
  jumpScale: number;
}

/** Ticks a fall tile waits after being stood on, how long it is gone, and how far it drops. */
export const TILE_WAIT = 30;
export const TILE_GONE = 150;

/** Per-run marks the simulation keeps: tick a tile was stepped on, or a door burst. */
export type Marks = Record<number, number>;

export function swing(box: Box, tick: number): number {
  const m = box.move;
  if (!m) return 0;
  return fsin((TAU * tick) / m.period + m.phase);
}

/** Drop of a fall tile at `tick`, given the tick it was first stood on. */
export function tileDrop(touched: number | undefined, tick: number): number {
  if (touched === undefined) return 0;
  const t = tick - touched - TILE_WAIT;
  if (t <= 0 || t >= TILE_GONE) return 0;
  const s = t / 60;
  return Math.min(40, 0.5 * 30 * s * s);
}

export function boxCentre(box: Box, tick: number, out: V3, marks?: Marks, index = -1): V3 {
  const s = swing(box, tick);
  const a = box.move?.axis;
  out.x = box.c.x + (a ? a.x * s : 0);
  out.y = box.c.y + (a ? a.y * s : 0);
  out.z = box.c.z + (a ? a.z * s : 0);
  if (box.fall && marks) out.y -= tileDrop(marks[index], tick);
  return out;
}

/** True when a box no longer blocks: a burst door, or a tile that has dropped away. */
export function isGone(box: Box, index: number, marks: Marks, tick: number): boolean {
  if (box.door === 'fake') return marks[index] !== undefined;
  if (box.fall) return tileDrop(marks[index], tick) > 3;
  return false;
}

export function sweeperAngle(sw: Sweeper, tick: number): number {
  return sw.phase + sw.speed * tick;
}

export function sweeperDir(sw: Sweeper, tick: number): { x: number; z: number } {
  const a = sweeperAngle(sw, tick);
  return { x: fcos(a), z: fsin(a) };
}

export function gustOn(w: Wind, tick: number): boolean {
  const cycle = (((tick + w.phase) % w.period) + w.period) % w.period;
  return cycle < w.period * w.duty;
}

export const inZone = (z: Zone, x: number, y: number, zz: number): boolean =>
  Math.abs(x - z.c.x) <= z.h.x && Math.abs(y - z.c.y) <= z.h.y && Math.abs(zz - z.c.z) <= z.h.z;

/** Highest walkable top under a point, for the blob shadow. Not used by the simulation. */
export function groundBelow(world: World, tick: number, x: number, y: number, z: number, marks: Marks): number | null {
  let best: number | null = null;
  const c: V3 = { x: 0, y: 0, z: 0 };
  world.boxes.forEach((box, i) => {
    if (isGone(box, i, marks, tick)) return;
    boxCentre(box, tick, c, marks, i);
    if (Math.abs(x - c.x) > box.h.x || Math.abs(z - c.z) > box.h.z) return;
    const top = c.y + box.h.y;
    if (top <= y + 0.05 && (best === null || top > best)) best = top;
  });
  return best;
}

/** The segment a point is in, or the nearest one. */
export function segmentAt(world: World, x: number, z: number): Segment | undefined {
  let best: Segment | undefined;
  let bestD = Infinity;
  for (const s of world.segments) {
    const dx = Math.max(0, Math.abs(x - s.c.x) - s.h.x);
    const dz = Math.max(0, Math.abs(z - s.c.z) - s.h.z);
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}
