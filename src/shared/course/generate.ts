import { hashSeed, rng } from '../sim/math';
import type { World } from '../sim/world';
import { Builder, type Footprint } from './build';
import { corner, FINALES, PIECES, startPad, summit, type PieceId } from './pieces';

/**
 * Bump when the simulation, tuning or pieces change in a way that would make
 * an old replay play out differently. Runs are only compared within a version.
 */
export const COURSE_VERSION = 2;

export type ModId = 'classic' | 'gusty' | 'bouncy' | 'slippery' | 'night' | 'long' | 'double';

export const MODS: Record<ModId, { name: string; detail: string }> = {
  classic: { name: 'Classic', detail: 'No twist today.' },
  gusty: { name: 'Gusty', detail: 'Side gusts across the whole course.' },
  bouncy: { name: 'Bouncy', detail: 'Jumps go a quarter higher.' },
  slippery: { name: 'Slippery', detail: 'Two pieces have icy floors.' },
  night: { name: 'Night climb', detail: 'Lights down, eyes open.' },
  long: { name: 'Long climb', detail: 'Two extra pieces.' },
  double: { name: 'Double finale', detail: 'Two hard pieces before the summit.' },
};

/** Weekday twist. Day 0 (1970-01-01) was a Thursday. */
export function modFor(utcDay: number): ModId {
  const weekday = (utcDay + 4) % 7; // 0 Sunday
  return (['double', 'classic', 'gusty', 'bouncy', 'slippery', 'night', 'long'] as const)[weekday]!;
}

/** Everything needed to rebuild a course exactly. Small enough to send to every client. */
export interface CourseSpec {
  v: number;
  seed: string;
  mod: ModId;
  finale: PieceId;
  /** Fixed list instead of the generator, for tests and the tutorial. */
  pieces?: PieceId[];
}

/** The three finales offered for a seed's day. Derived from the seed alone. */
export function finaleOptions(seed: string): PieceId[] {
  const r = rng(hashSeed(`${seed}:finales`));
  const pool = [...FINALES];
  const out: PieceId[] = [];
  while (out.length < 3) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
  return out;
}

const byLevel = (lo: number, hi: number, used: Set<PieceId>, exclude: PieceId[] = []) =>
  (Object.keys(PIECES) as PieceId[]).filter(
    (id) => PIECES[id].level >= lo && PIECES[id].level <= hi && !used.has(id) && !exclude.includes(id)
  );

/**
 * The ordered pieces for a spec: warm-up, a spotlight piece that comes back twice in a new layout,
 * a breather, the hard section, and the voted finale. Pieces in `avoid` (yesterday's course) are
 * skipped while anything else fits, so two days in a row rarely share more than a piece or two.
 */
export function planPieces(spec: CourseSpec, avoid: readonly PieceId[] = []): PieceId[] {
  if (spec.pieces) return spec.pieces;
  if (spec.v < 2) return planV1(spec);
  const r = rng(hashSeed(`${spec.seed}:plan`));
  const used = new Set<PieceId>([spec.finale]);
  const take = (lo: number, hi: number): PieceId => {
    let pool = byLevel(lo, hi, used, [...avoid]);
    if (pool.length === 0) pool = byLevel(lo, hi, used);
    if (pool.length === 0) pool = byLevel(1, 4, used);
    const id = pool[Math.floor(r() * pool.length)]!;
    used.add(id);
    return id;
  };
  const spotlight = take(2, 3);
  const warm = [take(1, 1), take(1, 2)];
  const middle = [spotlight, take(1, 1), spotlight];
  if (spec.mod === 'long') middle.push(take(2, 3), take(2, 3));
  const hard = [take(3, 4)];
  if (spec.mod === 'double') hard.push(take(3, 4));
  return [...warm, ...middle, ...hard, spec.finale];
}

/** The first plan, kept so days stored before version 2 rebuild exactly as they were played. */
function planV1(spec: CourseSpec): PieceId[] {
  const r = rng(hashSeed(`${spec.seed}:plan`));
  const used = new Set<PieceId>([spec.finale]);
  const take = (lo: number, hi: number): PieceId => {
    let pool = byLevel(lo, hi, used);
    if (pool.length === 0) pool = byLevel(1, 4, used);
    const id = pool[Math.floor(r() * pool.length)]!;
    used.add(id);
    return id;
  };
  const warm = [take(1, 1), take(1, 2)];
  const middle = [take(2, 3), take(1, 1), take(2, 3)];
  if (spec.mod === 'long') middle.push(take(2, 3), take(2, 3));
  const hard = [take(3, 4)];
  if (spec.mod === 'double') hard.push(take(3, 4));
  return [...warm, ...middle, ...hard, spec.finale];
}

/** The piece that appears twice on a course, if any. */
export function spotlightOf(pieces: readonly PieceId[]): PieceId | null {
  return pieces.find((id, i) => pieces.indexOf(id) !== i) ?? null;
}

export interface Course {
  world: World;
  pieces: PieceId[];
  footprints: Footprint[];
}

export function buildCourse(spec: CourseSpec): Course {
  const pieces = planPieces(spec);
  const r = rng(hashSeed(`${spec.seed}:build`));
  const b = new Builder();
  b.begin('start');
  startPad(b);
  b.end();

  // Turn after the warm-up and then every two pieces, always swinging back, so
  // the course zig-zags forward and can never cross itself.
  let side: 1 | -1 = r() < 0.5 ? 1 : -1;
  let out = false;
  const slippery = new Set<number>();
  if (spec.mod === 'slippery') {
    while (slippery.size < Math.min(2, pieces.length)) slippery.add(Math.floor(r() * pieces.length));
  }

  pieces.forEach((id, i) => {
    if (i >= 2 && i % 2 === 0) {
      b.begin('corner');
      corner(b, out ? (-side as 1 | -1) : side);
      b.end();
      if (out) side = r() < 0.5 ? 1 : -1;
      out = !out;
    }
    const first = b.world.boxes.length;
    b.begin(id);
    PIECES[id].build(b, rng(hashSeed(`${spec.seed}:piece:${i}`)));
    b.end();
    if (slippery.has(i)) {
      // Every floor except the landing (always the piece's last box), so respawns are on grip.
      for (let k = first; k < b.world.boxes.length - 1; k++) {
        const box = b.world.boxes[k]!;
        if (box.role === 'floor') box.slip = true;
      }
    }
  });

  b.begin('summit');
  summit(b);
  b.end();

  const world = b.world;
  if (spec.mod === 'bouncy') world.jumpScale = 1.12;
  if (spec.mod === 'gusty') {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const f of b.footprints) {
      x0 = Math.min(x0, f.x0);
      x1 = Math.max(x1, f.x1);
      z0 = Math.min(z0, f.z0);
      z1 = Math.max(z1, f.z1);
    }
    const push = r() < 0.5 ? 1.7 : -1.7;
    world.winds.push({
      c: { x: (x0 + x1) / 2, y: b.y / 2, z: (z0 + z1) / 2 },
      h: { x: (x1 - x0) / 2 + 5, y: b.y / 2 + 10, z: (z1 - z0) / 2 + 5 },
      x: push,
      z: 0,
      period: 260,
      phase: 0,
      duty: 0.3,
    });
  }
  return { world, pieces, footprints: b.footprints };
}

/**
 * Today's spec from the day's seed, the community's finale pick and yesterday's pieces (to avoid).
 * The plan is stored in the spec, so clients rebuild it without knowing yesterday.
 */
export function daySpec(seed: string, utcDay: number, finale: PieceId | null, avoid: readonly PieceId[] = []): CourseSpec {
  const options = finaleOptions(seed);
  const spec: CourseSpec = { v: COURSE_VERSION, seed, mod: modFor(utcDay), finale: finale && options.includes(finale) ? finale : options[0]! };
  return { ...spec, pieces: planPieces(spec, avoid) };
}
