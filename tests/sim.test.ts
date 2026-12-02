import { describe, expect, it } from 'vitest';
import { buildCourse, daySpec } from '../src/shared/course/generate';
const generateCourse = (seed: string) => buildCourse(daySpec(seed, 20_416, null)).world;
import { DIR_X, DIR_Z, fcos, fsin } from '../src/shared/sim/math';
import { EV, NO_INPUT, spawnBody, step, type Body, type Input } from '../src/shared/sim/step';
import { T } from '../src/shared/sim/tuning';

const FORWARD = 64; // +z

function run(seed: string, inputs: (tick: number, b: Body) => Input, ticks: number): Body {
  const world = generateCourse(seed);
  const b = spawnBody(world);
  for (let i = 0; i < ticks; i++) step(world, b, inputs(i, b));
  return b;
}

function fingerprint(b: Body): string {
  return [b.tick, b.x, b.y, b.z, b.vx, b.vy, b.vz, b.falls, b.hits, b.checkpoint].join(',');
}

describe('deterministic math', () => {
  it('matches Math.sin closely', () => {
    for (let x = -50; x <= 50; x += 0.0137) {
      expect(Math.abs(fsin(x) - Math.sin(x))).toBeLessThan(1e-9);
      expect(Math.abs(fcos(x) - Math.cos(x))).toBeLessThan(1e-9);
    }
  });
  it('has unit directions', () => {
    for (let i = 0; i < 256; i++) expect(Math.hypot(DIR_X[i]!, DIR_Z[i]!)).toBeCloseTo(1, 9);
    expect(DIR_Z[FORWARD]).toBeCloseTo(1, 9);
  });
});

describe('simulation', () => {
  it('rests on the start pad', () => {
    const b = run('a', () => NO_INPUT, 300);
    expect(b.y).toBe(0);
    expect(b.ground).toBeGreaterThanOrEqual(0);
    expect(b.falls).toBe(0);
  });

  it('jumps about two metres', () => {
    const world = generateCourse('a');
    const b = spawnBody(world);
    for (let i = 0; i < 10; i++) step(world, b, NO_INPUT);
    let top = 0;
    let jumped = false;
    for (let i = 0; i < 60; i++) {
      step(world, b, { ...NO_INPUT, jump: true });
      if (b.events & EV.jump) jumped = true;
      top = Math.max(top, b.y);
    }
    expect(jumped).toBe(true);
    expect(top).toBeGreaterThan(1.8);
    expect(top).toBeLessThan(2.4);
  });

  it('short hop when jump is released early', () => {
    const world = generateCourse('a');
    const b = spawnBody(world);
    for (let i = 0; i < 10; i++) step(world, b, NO_INPUT);
    let top = 0;
    for (let i = 0; i < 60; i++) {
      step(world, b, { ...NO_INPUT, jump: i < 4 });
      top = Math.max(top, b.y);
    }
    expect(top).toBeLessThan(1.2);
  });

  it('reaches full speed and falls off the end of a run', () => {
    const b = run('a', () => ({ dir: 0, mag: 7, jump: false, dive: false }), 120);
    expect(b.falls).toBe(1);
  });

  it('replays exactly from the same inputs', () => {
    const script = (i: number): Input => ({
      dir: (FORWARD + Math.floor(i / 40) * 7) & 255,
      mag: 7,
      jump: i % 50 < 20,
      dive: i % 170 === 90,
    });
    const a = fingerprint(run('2026-11-24', script, 1800));
    const b = fingerprint(run('2026-11-24', script, 1800));
    expect(a).toBe(b);
  });

  it('keeps the tuning inside sane limits', () => {
    expect(T.jumpSpeed ** 2 / (2 * T.gravity)).toBeLessThan(2.5);
  });
});
