/** Ticks per second. The simulation never runs at any other rate. */
export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

/**
 * Movement feel. During the feel prototype the dev panel edits these live.
 * Once ranked runs exist they are frozen: a change makes old runs replay
 * differently, so it needs a new course version.
 */
export const T = {
  runSpeed: 7.2,
  groundAccel: 70,
  airAccel: 34,
  groundStop: 55,
  gravity: 32,
  /** Gravity is this much stronger while falling: a snappier arc than a symmetric one. */
  fallGravity: 1.22,
  jumpSpeed: 12.1,
  /** Releasing jump while rising keeps this share of the upward speed. */
  jumpCut: 0.45,
  maxFall: 38,
  coyoteTicks: 6,
  bufferTicks: 8,
  diveSpeed: 10.5,
  diveHop: 5.5,
  slideTicks: 14,
  slideStop: 18,
  knockSpeed: 9.5,
  knockUp: 7,
  stunTicks: 34,
  respawnTicks: 30,
  /** Ledges up to this height are walked onto, so stairs need no jump. */
  stepUp: 0.42,
  /** In the air, a ledge this close above the feet is climbed onto instead of missed by a toe. */
  mantle: 0.34,
};

export type Tuning = typeof T;

/** Player shape: an upright cylinder. */
export const RADIUS = 0.38;
export const HEIGHT = 1.0;
