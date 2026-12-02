import { describe, expect, it } from 'vitest';
import { overlaps } from '../src/shared/course/build';
import { buildCourse, daySpec, finaleOptions, modFor, planPieces, spotlightOf, type CourseSpec } from '../src/shared/course/generate';
import { FINALES, PIECES } from '../src/shared/course/pieces';
import { botRun } from '../src/shared/sim/bot';
import { checkpointTicks, decodeReplay, encodeReplay, simulateRun } from '../src/shared/sim/replay';
import { NO_INPUT, type Input } from '../src/shared/sim/step';

const DAY0 = 20_416; // 2025-11-24, a Monday

describe('course generator', () => {
  it('builds 10,000 courses that never cross themselves', { timeout: 120_000 }, () => {
    for (let i = 0; i < 10_000; i++) {
      const spec = daySpec(`seed-${i}`, DAY0 + (i % 7), null);
      const { world, pieces, footprints } = buildCourse(spec);
      expect(pieces.at(-1)).toBe(spec.finale);
      // One spotlight piece comes back twice; nothing else repeats.
      expect(new Set(pieces).size).toBe(pieces.length - 1);
      expect(spotlightOf(pieces)).not.toBeNull();
      // Footprints of pieces that are not neighbours must not touch.
      for (let a = 0; a < footprints.length; a++) {
        for (let b = a + 2; b < footprints.length; b++) {
          if (overlaps(footprints[a]!, footprints[b]!, 0.5)) {
            throw new Error(`seed-${i}: pieces ${a} and ${b} overlap (${pieces.join(',')})`);
          }
        }
      }
      expect(world.checkpoints.length).toBe(pieces.length);
      expect(world.summit.c.y).toBeGreaterThan(8);
    }
  });

  it('starts easy and ends hard', () => {
    for (let i = 0; i < 500; i++) {
      const pieces = planPieces(daySpec(`curve-${i}`, DAY0, null));
      expect(PIECES[pieces[0]!].level).toBe(1);
      expect(PIECES[pieces.at(-2)!].level).toBeGreaterThanOrEqual(3);
    }
  });

  it('offers three different finales, and honours the vote', () => {
    const options = finaleOptions('x');
    expect(new Set(options).size).toBe(3);
    for (const o of options) expect(FINALES).toContain(o);
    expect(daySpec('x', DAY0, options[2]!).finale).toBe(options[2]);
    expect(daySpec('x', DAY0, 'hops').finale).toBe(options[0]);
  });

  it('gives each weekday its twist', () => {
    const mods = Array.from({ length: 7 }, (_, i) => modFor(DAY0 + i));
    expect(mods).toEqual(['classic', 'gusty', 'bouncy', 'slippery', 'night', 'long', 'double']);
    const long = planPieces(daySpec('l', DAY0 + 5, null)).length;
    const normal = planPieces(daySpec('l', DAY0, null)).length;
    expect(long).toBe(normal + 2);
    expect(buildCourse(daySpec('b', DAY0 + 2, null)).world.jumpScale).toBeGreaterThan(1);
  });

  it('changes the pieces from one day to the next', () => {
    let prev: string[] = [];
    let shared = 0;
    let worst = 0;
    const seen = new Set<string>();
    for (let d = 0; d < 60; d++) {
      const pieces = planPieces(daySpec(`run-${d}`, DAY0 + d, null, prev as never[]));
      const middle = pieces.slice(0, -1); // the finale is the community's pick, so it may repeat
      const same = new Set(middle.filter((p) => prev.includes(p))).size;
      shared += same;
      worst = Math.max(worst, same);
      seen.add(middle.join(','));
      prev = pieces;
    }
    expect(seen.size).toBeGreaterThan(50);
    expect(shared / 59).toBeLessThan(2.3);
    expect(worst).toBeLessThanOrEqual(4);
  });

  it('rebuilds days stored before version 2 with their original plan', () => {
    const old: CourseSpec = { v: 1, seed: 'legacy', mod: 'classic', finale: 'hammers' };
    const pieces = planPieces(old);
    expect(new Set(pieces).size).toBe(pieces.length);
    expect(pieces).toHaveLength(7);
  });

  it('is the same course every time from the same spec', () => {
    const spec = daySpec('same', DAY0 + 3, null);
    expect(JSON.stringify(buildCourse(spec).world)).toBe(JSON.stringify(buildCourse(spec).world));
  });
});

describe('replays', () => {
  const sample: Input[] = Array.from({ length: 3000 }, (_, i) =>
    i % 300 < 20 ? NO_INPUT : { dir: (i >> 6) & 255, mag: 7, jump: i % 90 < 12, dive: i % 400 === 0 }
  );

  it('round-trips', () => {
    const text = encodeReplay(sample);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeReplay(text)).toEqual(sample.map((s) => (s.mag === 0 ? { ...s, dir: 0 } : s)));
    for (let n = 1; n < 8; n++) {
      const short = sample.slice(0, n);
      expect(decodeReplay(encodeReplay(short))?.length).toBe(n);
    }
  });

  it('rejects junk', () => {
    expect(decodeReplay('')).toBeNull();
    expect(decodeReplay('!!!!')).toBeNull();
    expect(decodeReplay('A')).toBeNull();
    // Over five minutes.
    expect(decodeReplay(encodeReplay(Array.from({ length: 18_001 }, () => NO_INPUT)))).toBeNull();
  });

  it('finishes a two-piece course by walking forward', () => {
    const spec: CourseSpec = { v: 1, seed: 't', mod: 'classic', finale: 'hops', pieces: [] };
    const { world } = buildCourse(spec);
    const walk: Input[] = Array.from({ length: 600 }, () => ({ dir: 64, mag: 7, jump: false, dive: false }));
    const result = simulateRun(world, decodeReplay(encodeReplay(walk))!);
    expect(result.finished).toBe(true);
    expect(result.ticks).toBeGreaterThan(60);
    expect(simulateRun(world, walk.slice(0, 60)).finished).toBe(false);
  });
});

describe('split times', () => {
  it('records the tick each checkpoint is reached, in order', () => {
    const { world } = buildCourse({ v: 1, seed: 'splits', mod: 'classic', finale: 'hops', pieces: ['hops', 'pushers'] });
    const run = botRun(world, 60 * 120);
    expect(run.finished).toBe(true);
    const splits = checkpointTicks(world, run.inputs);
    expect(splits).toHaveLength(2);
    expect(splits[0]!).toBeGreaterThan(0);
    expect(splits[1]!).toBeGreaterThan(splits[0]!);
    expect(splits[1]!).toBeLessThan(run.ticks);
  });
});