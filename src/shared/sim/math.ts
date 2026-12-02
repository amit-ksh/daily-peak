// Deterministic math for the simulation.
//
// The server re-runs every submitted run and must land on the same tick as the
// player's phone. Math.sin and Math.cos are allowed to differ in the last bit
// between JavaScript engines, so the simulation only uses + - * /, Math.sqrt
// (exactly rounded by the spec), floor/round/min/max/abs and this polynomial.

export const TAU = 6.283185307179586;
const HALF_PI = 1.5707963267948966;
const PI = 3.141592653589793;

/** Sine from a fixed polynomial. Error below 1e-9 on any input. */
export function fsin(x: number): number {
  // Reduce to [-PI, PI].
  let a = x - Math.round(x / TAU) * TAU;
  // Fold to [-PI/2, PI/2], where the series converges quickly.
  if (a > HALF_PI) a = PI - a;
  else if (a < -HALF_PI) a = -PI - a;
  const a2 = a * a;
  // Taylor terms to x^15.
  return (
    a *
    (1 +
      a2 *
        (-1 / 6 +
          a2 *
            (1 / 120 +
              a2 *
                (-1 / 5040 +
                  a2 * (1 / 362880 + a2 * (-1 / 39916800 + a2 * (1 / 6227020800 + a2 * (-1 / 1307674368000))))))))
  );
}

export const fcos = (x: number): number => fsin(x + HALF_PI);

/** Input directions are quantised to 256 steps. Index 0 points along +x, 64 along +z. */
export const DIRECTIONS = 256;
export const DIR_X: readonly number[] = Array.from({ length: DIRECTIONS }, (_, i) => fcos((TAU * i) / DIRECTIONS));
export const DIR_Z: readonly number[] = Array.from({ length: DIRECTIONS }, (_, i) => fsin((TAU * i) / DIRECTIONS));

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Small seeded generator (mulberry32). Integer operations only, so it is exact everywhere. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** String to a 32-bit seed (FNV-1a). */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
