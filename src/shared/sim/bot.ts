import { DIRECTIONS } from './math';
import { spawnBody, step, type Body, type Input } from './step';
import { groundBelow, type World } from './world';

/**
 * A plain waypoint-following player used by tests and the empty-day demo
 * check. It is not clever: it walks at the next waypoint, jumps at gaps and
 * steps up, and simply tries again after a fall. If it can finish a course,
 * a person certainly can.
 */
export function botInput(world: World, b: Body, state: { k: number; wasRespawn: boolean }): Input {
  const route = world.route;
  if (b.respawn > 0) {
    state.wasRespawn = true;
    return { dir: 0, mag: 0, jump: false, dive: false };
  }
  if (state.wasRespawn) {
    state.wasRespawn = false;
    // Resume from the waypoint nearest the respawn point.
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i <= Math.min(state.k, route.length - 1); i++) {
      const p = route[i]!;
      const d = (p.x - b.x) ** 2 + (p.z - b.z) ** 2 + (p.y - b.y) ** 2 * 4;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    state.k = best;
  }
  let target = route[Math.min(state.k, route.length - 1)]!;
  while (state.k < route.length - 1) {
    const d = Math.hypot(target.x - b.x, target.z - b.z);
    if (d < 0.7 && b.y >= target.y - 0.3) {
      state.k++;
      target = route[state.k]!;
    } else break;
  }
  const dx = target.x - b.x;
  const dz = target.z - b.z;
  const dist = Math.hypot(dx, dz);
  const dir = Math.round((Math.atan2(dz, dx) / (Math.PI * 2)) * DIRECTIONS) & (DIRECTIONS - 1);
  const grounded = b.ground >= 0;
  let jump = false;
  if (grounded && dist > 0.2) {
    const ux = dx / dist;
    const uz = dz / dist;
    const ahead = groundBelow(world, b.tick, b.x + ux * 0.75, b.y + 0.3, b.z + uz * 0.75, b.marks);
    const gap = ahead === null || ahead < b.y - 0.6;
    const climb = target.y > b.y + 0.45 && dist < 5;
    const blocked = Math.hypot(b.vx, b.vz) < 1 && dist > 1 && b.slide === 0 && b.stun === 0;
    jump = gap || climb || blocked;
  } else if (!grounded && b.vy > 0) jump = true;
  return { dir, mag: dist < 0.3 ? 0 : 7, jump, dive: false };
}

const cloneBody = (b: Body): Body => ({ ...b, marks: { ...b.marks } });

/** Would following the plain policy (or standing still) for a moment end in a knock or a fall? */
function trouble(world: World, b: Body, state: { k: number; wasRespawn: boolean }, wait: boolean): boolean {
  const sim = cloneBody(b);
  const s = { ...state };
  for (let i = 0; i < 40; i++) {
    const input = wait ? { dir: 0, mag: 0, jump: false, dive: false } : botInput(world, sim, s);
    step(world, sim, input);
    if (sim.hits > b.hits || sim.falls > b.falls) return true;
    if (sim.summitAt > 0) return false;
  }
  return false;
}

/** The bot's input for this tick, with a little patience: hold back when going now runs into something and waiting does not. */
export function botStep(world: World, b: Body, state: { k: number; wasRespawn: boolean }): Input {
  const input = botInput(world, b, state);
  if (b.ground >= 0 && b.respawn === 0 && trouble(world, b, state, false) && !trouble(world, b, state, true)) {
    return { dir: 0, mag: 0, jump: false, dive: false };
  }
  return input;
}

export function botRun(world: World, maxTicks: number): { finished: boolean; ticks: number; falls: number; inputs: Input[] } {
  const b = spawnBody(world);
  const state = { k: 0, wasRespawn: false };
  const inputs: Input[] = [];
  while (b.summitAt < 0 && b.tick < maxTicks) {
    const input = botStep(world, b, state);
    inputs.push(input);
    step(world, b, input);
  }
  return { finished: b.summitAt > 0, ticks: b.summitAt, falls: b.falls, inputs };
}
