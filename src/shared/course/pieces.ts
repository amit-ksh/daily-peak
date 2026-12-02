import type { Builder } from './build';

/**
 * Hand-made pieces. Each is completable on its own; the seed only moves values
 * inside ranges that keep it fair. Heights are floor tops, relative to the
 * entry. Every obstacle piece ends on a landing with a checkpoint.
 *
 * Jump reach with the default tuning: about 2.1 m up and 5 m across on the flat.
 */
export type PieceId =
  | 'hops'
  | 'sweeper'
  | 'doubleSweeper'
  | 'hammers'
  | 'pushers'
  | 'tiles'
  | 'conveyor'
  | 'bounce'
  | 'lift'
  | 'fanBridge'
  | 'doors';

export interface PieceInfo {
  id: PieceId;
  name: string;
  /** 1 easy to 4 hard. */
  level: number;
  build: (b: Builder, r: () => number) => void;
}

const pick = (r: () => number, lo: number, hi: number) => lo + (hi - lo) * r();
const sign = (r: () => number) => (r() < 0.5 ? 1 : -1);

function landing(b: Builder, depth = 7, width = 9): void {
  b.slab(0, 0, depth / 2, width, depth);
  b.checkpoint(depth / 2, width, depth);
  b.waypoint(0, depth / 2);
  b.advance(depth);
}

function stairs(b: Builder, steps: number, width = 6): void {
  for (let i = 1; i <= steps; i++) b.slab(0, i * 0.4, 0.6 + (i - 1) * 1.2, width, 1.2);
  b.waypoint(0, steps * 1.2 - 0.6, steps * 0.4);
  b.advance(steps * 1.2, steps * 0.4);
}

export function startPad(b: Builder): void {
  b.slab(0, 0, 5, 10, 10);
  const s = b.at(0, 2.5);
  b.world.spawn = { x: s.x, y: b.y, z: s.z };
  b.waypoint(0, 9);
  b.advance(10);
}

/** A climb of four steps to a square corner platform, then the course turns. */
export function corner(b: Builder, side: 1 | -1): void {
  stairs(b, 4, 8);
  b.slab(0, 0, 6.5, 13, 13);
  b.waypoint(0, 6.5);
  const c = b.at(0, 6.5);
  b.x = c.x;
  b.z = c.z;
  b.turn(side);
  b.advance(6.5);
}

export function summit(b: Builder): void {
  stairs(b, 3, 7);
  b.slab(0, 0, 5, 11, 10, 'summit');
  const c = b.at(0, 6.5);
  const h = b.heading % 2 === 0 ? { x: 5.5, z: 3.5 } : { x: 3.5, z: 5.5 };
  b.world.summit = { c: { x: c.x, y: b.y + 1.5, z: c.z }, h: { x: h.x, y: 2, z: h.z } };
  b.waypoint(0, 7);
  b.advance(10);
  b.par(2);
}

export const PIECES: Record<PieceId, PieceInfo> = {
  hops: {
    id: 'hops',
    name: 'Hop pads',
    level: 1,
    build(b, r) {
      const mover = 2 + Math.floor(r() * 2);
      let z = 0;
      let y = 0;
      for (let i = 0; i < 5; i++) {
        z += pick(r, 1.5, 2.3) + i * 0.08;
        y += 0.55;
        const dx = i === mover ? 0 : pick(r, -1.2, 1.2);
        const pad = b.slab(dx, y, z + 1.5, 3, 3, i === mover ? 'mover' : 'floor');
        if (i === mover) {
          pad.move = { axis: b.axis(pick(r, 2.0, 2.6), 0, 0), period: Math.round(pick(r, 150, 200)), phase: r() * 6.28 };
        }
        b.waypoint(dx, z + 1.5, y);
        z += 3;
      }
      b.advance(z + 1.6, y);
      landing(b);
      b.par(5.5);
    },
  },

  sweeper: {
    id: 'sweeper',
    name: 'Sweeper',
    level: 2,
    build(b, r) {
      const size = 13;
      b.slab(0, 0, size / 2, size, size);
      b.slab(0, 2.6, size / 2, 0.8, 0.8, 'pole', 2.6);
      b.sweeper(0, size / 2, { length: 6.1, speed: sign(r) * pick(r, 0.024, 0.034), phase: r() * 6.28, double: true }, 0.2, 0.75);
      b.waypoint(2.5, size / 2);
      b.waypoint(0, size - 0.5);
      b.advance(size);
      stairs(b, 4);
      landing(b, 6);
      b.par(6);
    },
  },

  doubleSweeper: {
    id: 'doubleSweeper',
    name: 'Double sweeper',
    level: 4,
    build(b, r) {
      const len = 19;
      b.slab(0, 0, len / 2, 12, len);
      const spin = sign(r);
      for (const [dz, low, high, s] of [
        [5, 0.2, 0.75, spin],
        [14, 0.85, 1.4, -spin],
      ] as const) {
        b.slab(0, 2.8, dz, 0.8, 0.8, 'pole', 2.8);
        b.sweeper(0, dz, { length: 5.6, speed: s * pick(r, 0.026, 0.036), phase: r() * 6.28, double: true }, low, high);
        b.waypoint(2.4, dz);
      }
      b.waypoint(0, len - 0.5);
      b.advance(len);
      stairs(b, 4);
      landing(b, 6);
      b.par(8);
    },
  },

  hammers: {
    id: 'hammers',
    name: 'Hammer walk',
    level: 3,
    build(b, r) {
      const len = 18;
      b.slab(0, 0, len / 2, 4.2, len);
      const period = Math.round(pick(r, 120, 150));
      const offset = r() * 6.28;
      for (let i = 0; i < 3; i++) {
        const dz = 4 + i * 5;
        const head = b.slab(0, 1.7, dz, 1.4, 1.4, 'danger', 1.45);
        head.knock = true;
        head.deco = 'hammer';
        head.move = { axis: b.axis(3.1, 0, 0), period, phase: offset + i * 2.1 };
        // Frame overhead. Only drawn and leaned on, never in the way of the walk.
        for (const side of [-1, 1]) b.slab(side * 4.4, 5.2, dz, 0.5, 0.5, 'pole', 6.4);
        b.slab(0, 5.4, dz, 9.3, 0.5, 'pole', 0.4);
        b.waypoint(0, dz);
      }
      b.waypoint(0, len - 0.5);
      b.advance(len);
      stairs(b, 3);
      landing(b, 6);
      b.par(7);
    },
  },

  pushers: {
    id: 'pushers',
    name: 'Pusher alley',
    level: 2,
    build(b, r) {
      const len = 17;
      b.slab(0, 0, len / 2, 5.4, len);
      for (const side of [-1, 1]) b.slab(side * 3.3, 1.6, len / 2, 1.2, len, 'wall', 1.6);
      const period = Math.round(pick(r, 120, 160));
      const first = sign(r);
      for (let i = 0; i < 4; i++) {
        const side = i % 2 === 0 ? first : -first;
        const dz = 3 + i * 3.7;
        const block = b.slab(side * 2.2, 1.5, dz, 1.6, 1.6, 'danger', 1.5);
        block.knock = true;
        block.move = { axis: b.axis(-side * 1.15, 0, 0), period, phase: r() * 6.28 };
        b.waypoint(-side * 1.4, dz);
      }
      b.waypoint(0, len - 0.5);
      b.advance(len);
      stairs(b, 2);
      landing(b, 6);
      b.par(6);
    },
  },

  tiles: {
    id: 'tiles',
    name: 'Falling tiles',
    level: 3,
    build(b, r) {
      const rows = 6;
      const size = 2.3;
      const gap = 0.3;
      for (let row = 0; row < rows; row++) {
        for (let col = -1; col <= 1; col++) {
          if (row > 0 && row < rows - 1 && r() < 0.12) continue;
          const tile = b.slab(col * (size + gap), 0, row * (size + gap) + size / 2 + gap, size, size, 'tile', 0.5);
          tile.fall = true;
        }
        b.waypoint(0, row * (size + gap) + size / 2 + gap);
      }
      b.advance(rows * (size + gap) + gap + 0.4);
      landing(b);
      b.par(5);
    },
  },

  conveyor: {
    id: 'conveyor',
    name: 'Back belt',
    level: 1,
    build(b, r) {
      const speed = pick(r, 2.6, 3.4);
      const back = b.dir(0, -speed);
      for (let i = 0; i < 2; i++) {
        const belt = b.slab(0, i * 0.4, 3.5 + i * 7, 6, 7, 'belt');
        belt.belt = { x: back.x, z: back.z };
        const bump = b.slab(pick(r, -1.8, 1.8), i * 0.4 + 0.55, 2 + i * 7 + r() * 3, 1.8, 0.8, 'wall', 0.9);
        bump.belt = { x: back.x, z: back.z };
        b.waypoint(0, 6 + i * 7, i * 0.4);
      }
      b.advance(14, 0.4);
      landing(b);
      b.par(5);
    },
  },

  bounce: {
    id: 'bounce',
    name: 'Bounce wall',
    level: 1,
    build(b, r) {
      const wall = pick(r, 3.6, 4.4);
      b.slab(0, 0, 4, 10, 8);
      const side = sign(r);
      const offset = side * pick(r, 1, 2.5);
      for (const x of [offset, offset - side * 4]) b.slab(x, 0.15, 5.4, 2.2, 2.2, 'bounce', 0.6).bounce = 18.5;
      b.waypoint(offset, 5.4);
      b.slab(0, wall, 8.75, 10, 1.5, 'wall', wall + 1.2);
      b.waypoint(offset * 0.5, 10.5, wall);
      b.advance(9.5, wall);
      landing(b, 8, 10);
      b.par(5);
    },
  },

  lift: {
    id: 'lift',
    name: 'Lift shaft',
    level: 3,
    build(b, r) {
      b.slab(0, 0, 2, 7, 4);
      let z = 4;
      let y = 0;
      for (let i = 0; i < 2; i++) {
        const rise = 4.4;
        const lift = b.slab(0, rise / 2 + 0.05, z + 1.4, 2.8, 2.8, 'mover', 0.6);
        lift.move = { axis: { x: 0, y: rise / 2, z: 0 }, period: Math.round(pick(r, 190, 230)), phase: r() * 6.28 };
        lift.c.y += y;
        // A floor at the bottom of the shaft, so missing the lift means waiting, not falling.
        b.slab(0, y, z + 1.4, 2.8, 2.8, 'floor', 0.6);
        b.waypoint(0, z + 1.4, y);
        z += 2.8;
        y += rise;
        b.slab(0, y, z + 1.6, 7, 3.2, 'floor', rise + 1.2);
        b.waypoint(0, z + 1.6, y);
        z += 3.2;
      }
      b.advance(z, y);
      landing(b, 6);
      b.par(9);
    },
  },

  fanBridge: {
    id: 'fanBridge',
    name: 'Fan bridge',
    level: 4,
    build(b, r) {
      const len = 16;
      const push = sign(r) * pick(r, 2.6, 3.3);
      b.slab(0, 0, len / 2, 1.9, len);
      // Fans on the windward side, drawn by the renderer from this pole.
      for (let i = 0; i < 3; i++) b.slab(-Math.sign(push) * 4.2, 2.6, 3 + i * 5, 0.6, 0.6, 'pole', 3.6).deco = 'fan';
      b.wind(len / 2, 8, len, push, Math.round(pick(r, 130, 170)), Math.round(r() * 100), 0.42);
      b.waypoint(0, len / 2);
      b.waypoint(0, len - 0.5);
      b.advance(len);
      landing(b);
      b.par(5);
    },
  },

  doors: {
    id: 'doors',
    name: 'Trick doors',
    level: 2,
    build(b, r) {
      b.slab(0, 0, 3, 10.5, 6);
      const fake = new Set<number>();
      while (fake.size < 2) fake.add(Math.floor(r() * 5));
      for (let i = 0; i < 5; i++) {
        const dx = (i - 2) * 2.05;
        const door = b.slab(dx, 2.4, 5.6, 1.8, 0.4, 'door', 2.4);
        door.door = fake.has(i) ? 'fake' : 'solid';
        if (i < 4) b.slab(dx + 1.025, 2.6, 5.6, 0.25, 0.6, 'pole', 2.6);
      }
      for (const side of [-1, 1]) b.slab(side * 5.3, 2.6, 5.6, 0.4, 0.6, 'pole', 2.6);
      const open = [...fake][0]!;
      b.waypoint((open - 2) * 2.05, 4.5);
      b.waypoint((open - 2) * 2.05, 7);
      b.slab(0, 0, 8, 10.5, 4);
      b.advance(10);
      landing(b, 6);
      b.par(4.5);
    },
  },
};

/** Pieces the community can vote in as tomorrow's finale. */
export const FINALES: readonly PieceId[] = ['hammers', 'doubleSweeper', 'tiles', 'fanBridge', 'lift'];
