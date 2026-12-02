import { clamp, DIR_X, DIR_Z } from './math';
import { DT, HEIGHT, RADIUS, T } from './tuning';
import {
  boxCentre,
  gustOn,
  inZone,
  isGone,
  sweeperDir,
  TILE_GONE,
  TILE_WAIT,
  type Marks,
  type V3,
  type World,
} from './world';

/** One tick of player input. This is all that is recorded for a replay. */
export interface Input {
  /** World direction, 0-255. See DIRECTIONS. */
  dir: number;
  /** Stick strength, 0 (none) to 7 (full). */
  mag: number;
  jump: boolean;
  dive: boolean;
}

export const NO_INPUT: Input = { dir: 0, mag: 0, jump: false, dive: false };

/** Things that happened this tick, for animation and sound. */
export const EV = {
  jump: 1,
  land: 2,
  bounce: 4,
  dive: 8,
  hit: 16,
  fall: 32,
  respawn: 64,
  checkpoint: 128,
  summit: 256,
  door: 512,
  bump: 1024,
} as const;

export interface Body {
  tick: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Index of the box stood on, or -1 in the air. */
  ground: number;
  coyote: number;
  buffer: number;
  jumpHeld: boolean;
  diveHeld: boolean;
  cut: boolean;
  diving: boolean;
  canDive: boolean;
  slide: number;
  stun: number;
  hitCooldown: number;
  /** Facing, a unit vector in x/z. */
  fx: number;
  fz: number;
  /** Ticks left before respawning, 0 when alive. */
  respawn: number;
  checkpoint: number;
  /** Tick the summit was reached, or -1. */
  summitAt: number;
  falls: number;
  hits: number;
  events: number;
  /** Landing speed of the last landing, for squash. */
  impact: number;
  marks: Marks;
}

const FACING: readonly [number, number][] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

export function spawnBody(world: World): Body {
  return {
    tick: 0,
    x: world.spawn.x,
    y: world.spawn.y,
    z: world.spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    ground: -1,
    coyote: 0,
    buffer: 0,
    jumpHeld: false,
    diveHeld: false,
    cut: true,
    diving: false,
    canDive: true,
    slide: 0,
    stun: 0,
    hitCooldown: 0,
    fx: 0,
    fz: 1,
    respawn: 0,
    checkpoint: -1,
    summitAt: -1,
    falls: 0,
    hits: 0,
    events: 0,
    impact: 0,
    marks: {},
  };
}

/** Put a body at a checkpoint, as if it had just respawned there. */
export function placeAt(world: World, b: Body, checkpoint: number): void {
  const cp = world.checkpoints[checkpoint];
  if (!cp) return;
  b.checkpoint = checkpoint;
  b.x = cp.spawn.x;
  b.y = cp.spawn.y;
  b.z = cp.spawn.z;
  [b.fx, b.fz] = FACING[cp.heading & 3]!;
}

const now: V3 = { x: 0, y: 0, z: 0 };
const next: V3 = { x: 0, y: 0, z: 0 };

/** Move a horizontal velocity toward a target by at most `rate * DT`. */
function approach(b: Body, tx: number, tz: number, rate: number): void {
  const dx = tx - b.vx;
  const dz = tz - b.vz;
  const d = Math.sqrt(dx * dx + dz * dz);
  const step = rate * DT;
  if (d <= step) {
    b.vx = tx;
    b.vz = tz;
  } else {
    b.vx += (dx / d) * step;
    b.vz += (dz / d) * step;
  }
}

function knock(b: Body, kx: number, kz: number, scale = 1): void {
  b.vx = kx * T.knockSpeed * scale;
  b.vz = kz * T.knockSpeed * scale;
  b.vy = T.knockUp;
  b.ground = -1;
  b.diving = false;
  b.slide = 0;
  b.stun = T.stunTicks;
  b.coyote = 0;
  b.hitCooldown = 20;
  b.cut = true;
  b.hits++;
  b.events |= EV.hit;
}

/** Advance one tick. Mutates and returns `b`. Pure apart from that. */
export function step(world: World, b: Body, input: Input): Body {
  const t = b.tick;
  const marks = b.marks;
  b.events = 0;

  if (b.respawn > 0) {
    b.respawn--;
    if (b.respawn === 0) {
      if (b.checkpoint >= 0) placeAt(world, b, b.checkpoint);
      else {
        b.x = world.spawn.x;
        b.y = world.spawn.y;
        b.z = world.spawn.z;
      }
      b.vx = b.vy = b.vz = 0;
      b.ground = -1;
      b.diving = false;
      b.slide = b.stun = 0;
      b.cut = true;
      b.events |= EV.respawn;
    }
    b.jumpHeld = input.jump;
    b.diveHeld = input.dive;
    b.tick++;
    return b;
  }

  const done = b.summitAt >= 0;
  const groundBox = b.ground >= 0 ? world.boxes[b.ground] : undefined;
  const grounded = groundBox !== undefined;
  const slip = groundBox?.slip === true;
  const control = !done && b.stun === 0 && b.slide === 0 && !b.diving;

  // Run.
  const mag = done ? 0 : clamp(input.mag, 0, 7) / 7;
  const dx = DIR_X[input.dir & 255]!;
  const dz = DIR_Z[input.dir & 255]!;
  if (control) {
    const speed = T.runSpeed * mag;
    let rate = grounded ? (mag > 0 ? T.groundAccel : T.groundStop) : T.airAccel * (mag > 0 ? 1 : 0.25);
    if (slip) rate *= mag > 0 ? 0.22 : 0.1;
    approach(b, dx * speed, dz * speed, rate);
    if (mag > 0) {
      b.fx = dx;
      b.fz = dz;
    }
  } else if (grounded) {
    approach(b, 0, 0, (b.slide > 0 ? T.slideStop : T.groundStop * 0.5) * (slip ? 0.15 : 1));
  }

  // Jump, with coyote time and a press buffer.
  const jumpPressed = input.jump && !b.jumpHeld;
  const divePressed = input.dive && !b.diveHeld;
  b.jumpHeld = input.jump;
  b.diveHeld = input.dive;
  if (jumpPressed && !done) b.buffer = T.bufferTicks;
  b.coyote = grounded ? T.coyoteTicks : Math.max(0, b.coyote - 1);
  if (b.buffer > 0 && b.coyote > 0 && b.stun === 0 && !b.diving) {
    b.vy = Math.max(b.vy, T.jumpSpeed * world.jumpScale);
    b.buffer = 0;
    b.coyote = 0;
    b.ground = -1;
    b.cut = false;
    b.slide = 0;
    b.events |= EV.jump;
  }
  if (b.buffer > 0) b.buffer--;
  if (!input.jump && !b.cut && b.vy > 0) {
    b.vy *= T.jumpCut;
    b.cut = true;
  }

  // Dive: a burst along the facing, once per time in the air.
  if (divePressed && !done && b.canDive && !b.diving && b.stun === 0) {
    b.diving = true;
    b.canDive = false;
    b.vx = b.fx * T.diveSpeed;
    b.vz = b.fz * T.diveSpeed;
    b.vy = Math.max(b.vy * 0.3, T.diveHop);
    b.cut = true;
    b.ground = -1;
    b.events |= EV.dive;
  }

  b.vy = Math.max(b.vy - T.gravity * (b.vy < 0 ? T.fallGravity : 1) * DT, -T.maxFall);

  // Ride whatever we stand on: moving platforms and belts.
  if (b.ground >= 0) {
    const box = world.boxes[b.ground]!;
    if (box.move) {
      boxCentre(box, t, now);
      boxCentre(box, t + 1, next);
      b.x += next.x - now.x;
      b.y += next.y - now.y;
      b.z += next.z - now.z;
    }
    if (box.belt) {
      b.x += box.belt.x * DT;
      b.z += box.belt.z * DT;
    }
    // A fall tile starts its countdown when stood on.
    if (box.fall) {
      const since = marks[b.ground];
      if (since === undefined || t - since >= TILE_WAIT + TILE_GONE) marks[b.ground] = t;
    }
  }

  // Wind pushes position, so standing still does not cancel it.
  for (const w of world.winds) {
    if (gustOn(w, t) && inZone(w, b.x, b.y + 0.5, b.z)) {
      b.x += w.x * DT;
      b.z += w.z * DT;
    }
  }

  // Horizontal move, then push out of walls.
  b.x += b.vx * DT;
  b.z += b.vz * DT;
  const wasGrounded = b.ground >= 0;
  for (let i = 0; i < world.boxes.length; i++) {
    const box = world.boxes[i]!;
    if (isGone(box, i, marks, t + 1)) continue;
    const c = boxCentre(box, t + 1, next, marks, i);
    const top = c.y + box.h.y;
    const bottom = c.y - box.h.y;
    if (b.y >= top - 0.001 || b.y + HEIGHT <= bottom) continue;
    const px = clamp(b.x, c.x - box.h.x, c.x + box.h.x);
    const pz = clamp(b.z, c.z - box.h.z, c.z + box.h.z);
    let nx = b.x - px;
    let nz = b.z - pz;
    const d2 = nx * nx + nz * nz;
    if (d2 >= RADIUS * RADIUS) continue;
    if (box.door === 'fake') {
      marks[i] = t + 1;
      b.events |= EV.door;
      continue;
    }
    // A low ledge is stepped onto instead of blocking.
    if ((wasGrounded || b.coyote > 0) && b.vy <= 0 && !box.knock && top - b.y <= T.stepUp) {
      b.y = top;
      b.vy = 0;
      b.ground = i;
      continue;
    }
    // In the air near the top of a ledge: climb onto it rather than slide down its face.
    if (!wasGrounded && b.vy <= 1.5 && !box.knock && !box.door && !box.bounce && top - b.y <= T.mantle && b.stun === 0) {
      // Pull the feet over the edge so the landing below finds the box.
      const d = Math.sqrt(d2);
      const keep = RADIUS * 0.6;
      if (d > keep && d > 1e-6) {
        b.x -= (nx / d) * (d - keep);
        b.z -= (nz / d) * (d - keep);
      }
      b.y = top;
      b.vy = 0;
      b.ground = i;
      b.impact = 4;
      b.events |= EV.land;
      continue;
    }
    let depth: number;
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      nx /= d;
      nz /= d;
      depth = RADIUS - d;
    } else {
      // Centre inside the box: leave by the nearest side.
      const ox = box.h.x + RADIUS - Math.abs(b.x - c.x);
      const oz = box.h.z + RADIUS - Math.abs(b.z - c.z);
      if (ox < oz) {
        nx = b.x >= c.x ? 1 : -1;
        nz = 0;
        depth = ox;
      } else {
        nx = 0;
        nz = b.z >= c.z ? 1 : -1;
        depth = oz;
      }
    }
    b.x += nx * depth;
    b.z += nz * depth;
    const vn = b.vx * nx + b.vz * nz;
    if (box.knock && b.hitCooldown === 0) {
      // Knocked along the way the box is moving, or straight back off a still one.
      boxCentre(box, t, now);
      let kx = next.x - now.x;
      let kz = next.z - now.z;
      const k = Math.sqrt(kx * kx + kz * kz);
      if (k > 0.004) {
        kx /= k;
        kz /= k;
      } else {
        kx = nx;
        kz = nz;
      }
      knock(b, kx, kz);
    } else if (vn < 0) {
      b.vx -= vn * nx;
      b.vz -= vn * nz;
      if (box.door === 'solid' && vn < -3) {
        b.vx += nx * 4;
        b.vz += nz * 4;
        b.events |= EV.bump;
      }
    }
  }

  // Vertical move, then land or bump.
  const prevY = b.y;
  b.y += b.vy * DT;
  b.ground = -1;
  const foot = RADIUS * 0.85;
  for (let i = 0; i < world.boxes.length; i++) {
    const box = world.boxes[i]!;
    if (isGone(box, i, marks, t + 1)) continue;
    const c = boxCentre(box, t + 1, next, marks, i);
    const px = clamp(b.x, c.x - box.h.x, c.x + box.h.x);
    const pz = clamp(b.z, c.z - box.h.z, c.z + box.h.z);
    const ex = b.x - px;
    const ez = b.z - pz;
    if (ex * ex + ez * ez >= foot * foot) continue;
    const top = c.y + box.h.y;
    const bottom = c.y - box.h.y;
    const prevTop = boxCentre(box, t, now, marks, i).y + box.h.y;
    if (b.vy <= 0 && prevY >= prevTop - 0.02 && b.y <= top) {
      b.y = top;
      if (box.bounce) {
        b.vy = box.bounce;
        b.cut = true;
        b.coyote = 0;
        b.buffer = 0;
        b.diving = false;
        b.canDive = true;
        b.events |= EV.bounce;
        continue;
      }
      if (!wasGrounded) {
        b.impact = -b.vy;
        if (b.vy < -3) b.events |= EV.land;
      }
      b.vy = 0;
      b.ground = i;
      b.canDive = true;
      if (b.diving) {
        b.diving = false;
        b.slide = T.slideTicks;
      }
    } else if (b.vy > 0 && prevY + HEIGHT <= bottom + 0.02 && b.y + HEIGHT > bottom) {
      b.y = bottom - HEIGHT;
      b.vy = 0;
    }
  }

  // Sweepers.
  if (b.hitCooldown > 0) b.hitCooldown--;
  for (const sw of world.sweepers) {
    if (b.y + HEIGHT < sw.y0 || b.y > sw.y1) continue;
    const d = sweeperDir(sw, t + 1);
    const rx = b.x - sw.x;
    const rz = b.z - sw.z;
    const along = clamp(rx * d.x + rz * d.z, sw.double ? -sw.length : 0, sw.length);
    const cx = sw.x + d.x * along;
    const cz = sw.z + d.z * along;
    const ox = b.x - cx;
    const oz = b.z - cz;
    const reach = RADIUS + (sw.y1 - sw.y0) * 0.5;
    if (ox * ox + oz * oz >= reach * reach) continue;
    // Push out, then knock along the bar's swing.
    const dist = Math.sqrt(ox * ox + oz * oz);
    if (dist > 1e-6) {
      b.x = cx + (ox / dist) * reach;
      b.z = cz + (oz / dist) * reach;
    }
    if (b.hitCooldown > 0) continue;
    const spin = sw.speed >= 0 ? 1 : -1;
    const side = along >= 0 ? 1 : -1;
    knock(b, -d.z * spin * side, d.x * spin * side);
  }

  // Checkpoints and the summit.
  for (let i = b.checkpoint + 1; i < world.checkpoints.length; i++) {
    if (inZone(world.checkpoints[i]!, b.x, b.y + 0.5, b.z)) {
      b.checkpoint = i;
      b.events |= EV.checkpoint;
    }
  }
  if (!done && inZone(world.summit, b.x, b.y + 0.5, b.z)) {
    b.summitAt = t + 1;
    b.events |= EV.summit;
  }

  const base = b.checkpoint >= 0 ? world.checkpoints[b.checkpoint]!.spawn.y : world.spawn.y;
  if (b.y < base - world.fallDepth) {
    b.respawn = T.respawnTicks;
    b.falls++;
    b.events |= EV.fall;
  }

  if (b.stun > 0) b.stun--;
  if (b.slide > 0) b.slide--;
  b.tick++;
  return b;
}
