import { TICK_RATE } from '../sim/tuning';
import type { Box, Role, Sweeper, V3, World } from '../sim/world';

/** Forward vectors for headings 0-3. Right is forward x up: (-fz, fx). */
const FWD: readonly [number, number][] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

export interface Footprint {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
}

/**
 * Lays pieces end to end. The cursor is the middle of the exit edge of the last
 * piece, at its floor height, facing `heading`. Pieces describe themselves in
 * local terms: `dx` to the right, `dz` forward, heights relative to the cursor.
 */
export class Builder {
  readonly world: World = {
    boxes: [],
    sweepers: [],
    winds: [],
    checkpoints: [],
    segments: [],
    route: [],
    summit: { c: { x: 0, y: 0, z: 0 }, h: { x: 0, y: 0, z: 0 } },
    spawn: { x: 0, y: 0, z: 2 },
    fallDepth: 9,
    par: 0,
    jumpScale: 1,
  };
  readonly footprints: Footprint[] = [];
  x = 0;
  y = 0;
  z = 0;
  heading = 0;
  piece = '';
  private pieceStart = { x: 0, y: 0, z: 0, boxes: 0 };

  get fwd(): [number, number] {
    return FWD[this.heading]!;
  }

  /** Local offset to world x/z. */
  at(dx: number, dz: number): { x: number; z: number } {
    const [fx, fz] = this.fwd;
    return { x: this.x + -fz * dx + fx * dz, z: this.z + fx * dx + fz * dz };
  }

  /** Local direction (right, forward) to world. */
  dir(rx: number, rz: number): { x: number; z: number } {
    const [fx, fz] = this.fwd;
    return { x: -fz * rx + fx * rz, z: fx * rx + fz * rz };
  }

  /** Local half sizes (width across, depth along) to world x/z half sizes. */
  private halves(w: number, d: number): { x: number; z: number } {
    return this.heading % 2 === 0 ? { x: w / 2, z: d / 2 } : { x: d / 2, z: w / 2 };
  }

  /** A slab whose top is at `top`, centred at local (dx, dz), `w` across and `d` along. */
  slab(dx: number, top: number, dz: number, w: number, d: number, role: Role = 'floor', thick = 1.2): Box {
    const p = this.at(dx, dz);
    const h = this.halves(w, d);
    const box: Box = { c: { x: p.x, y: this.y + top - thick / 2, z: p.z }, h: { x: h.x, y: thick / 2, z: h.z }, role };
    this.world.boxes.push(box);
    return box;
  }

  /** Local swing (right, up, forward) to a world mover axis. */
  axis(rx: number, ry: number, rz: number): V3 {
    const d = this.dir(rx, rz);
    return { x: d.x, y: ry, z: d.z };
  }

  sweeper(dx: number, dz: number, sw: Omit<Sweeper, 'x' | 'z' | 'y0' | 'y1'>, low: number, high: number): void {
    const p = this.at(dx, dz);
    this.world.sweepers.push({ ...sw, x: p.x, z: p.z, y0: this.y + low, y1: this.y + high });
  }

  /** Sideways gusts over local area, pushing toward local +x (right) when `push` is positive. */
  wind(dz: number, w: number, d: number, push: number, period: number, phase: number, duty: number): void {
    const p = this.at(0, dz);
    const h = this.halves(w, d);
    const v = this.dir(push, 0);
    this.world.winds.push({ c: { x: p.x, y: this.y + 2, z: p.z }, h: { x: h.x, y: 4, z: h.z }, x: v.x, z: v.z, period, phase, duty });
  }

  /** A checkpoint over a slab centred at local dz, spawn near its entry side. */
  checkpoint(dz: number, w: number, d: number): void {
    const s = this.at(0, dz - d / 2 + 1.2);
    const c = this.at(0, dz);
    const h = this.halves(w, d);
    this.world.checkpoints.push({
      c: { x: c.x, y: this.y + 1, z: c.z },
      h: { x: h.x, y: 1.5, z: h.z },
      spawn: { x: s.x, y: this.y, z: s.z },
      heading: this.heading,
    });
  }

  /** A point for the test bot, local. */
  waypoint(dx: number, dz: number, up = 0): void {
    const p = this.at(dx, dz);
    this.world.route.push({ x: p.x, y: this.y + up, z: p.z });
  }

  advance(dz: number, rise = 0): void {
    const p = this.at(0, dz);
    this.x = p.x;
    this.z = p.z;
    this.y += rise;
  }

  /** Turn on the spot: +1 right, -1 left. */
  turn(side: 1 | -1): void {
    this.heading = (this.heading + (side === 1 ? 3 : 1)) % 4;
  }

  par(seconds: number): void {
    this.world.par += Math.round(seconds * TICK_RATE);
  }

  begin(name: string): void {
    this.piece = name;
    this.pieceStart = { x: this.x, y: this.y, z: this.z, boxes: this.world.boxes.length };
  }

  /** Records the piece's footprint (for overlap checks) and camera segment. */
  end(): Footprint {
    let x0 = Infinity;
    let x1 = -Infinity;
    let z0 = Infinity;
    let z1 = -Infinity;
    for (let i = this.pieceStart.boxes; i < this.world.boxes.length; i++) {
      const b = this.world.boxes[i]!;
      const reach = b.move ? Math.abs(b.move.axis.x) + Math.abs(b.move.axis.z) : 0;
      x0 = Math.min(x0, b.c.x - b.h.x - reach);
      x1 = Math.max(x1, b.c.x + b.h.x + reach);
      z0 = Math.min(z0, b.c.z - b.h.z - reach);
      z1 = Math.max(z1, b.c.z + b.h.z + reach);
    }
    const fp: Footprint = { x0, x1, z0, z1, y: this.pieceStart.y };
    this.footprints.push(fp);
    this.world.segments.push({
      c: { x: (x0 + x1) / 2, y: (this.pieceStart.y + this.y) / 2, z: (z0 + z1) / 2 },
      h: { x: (x1 - x0) / 2, y: Math.abs(this.y - this.pieceStart.y) / 2 + 3, z: (z1 - z0) / 2 },
      heading: this.heading,
      piece: this.piece,
    });
    return fp;
  }
}

/** Two footprints overlap, with a margin, unless one is well above the other. */
export function overlaps(a: Footprint, b: Footprint, margin = 1.5): boolean {
  if (Math.abs(a.y - b.y) > 12) return false;
  return a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.z0 < b.z1 + margin && b.z0 < a.z1 + margin;
}
