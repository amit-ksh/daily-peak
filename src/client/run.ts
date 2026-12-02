import * as THREE from 'three';
import type { Ghost } from '../shared/api';
import type { Look } from '../shared/looks';
import { DIRECTIONS } from '../shared/sim/math';
import { decodeReplay, encodeReplay } from '../shared/sim/replay';
import { EV, NO_INPUT, placeAt, spawnBody, step, type Body, type Input } from '../shared/sim/step';
import { DT } from '../shared/sim/tuning';
import { groundBelow, isGone, segmentAt, type World } from '../shared/sim/world';
import type { Controls } from './input';
import { CourseView } from './render/course';
import { brushedDanger, Effects } from './render/effects';
import type { Stage } from './render/stage';
import { PALETTE } from './render/toon';
import { Wob } from './render/wob';
import { play } from './sound';
import { reducedMotion } from './ui';

export const view = { distance: 7.6, height: 4.1 };

interface GhostRunner {
  body: Body;
  inputs: Input[];
  wob: Wob;
  label: HTMLElement;
  prev: { x: number; y: number; z: number };
  events: number;
}

export type Phase = 'idle' | 'flyover' | 'countdown' | 'running' | 'done';

export interface RunHooks {
  onCountdown?: (n: number) => void;
  onGo?: () => void;
  onCheckpoint?: (index: number, of: number) => void;
  onFall?: () => void;
  onNearMiss?: () => void;
  onSummit?: (ticks: number, replay: string, body: Body) => void;
}

const blob = (opacity: number) =>
  new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 20),
    new THREE.MeshBasicMaterial({ color: PALETTE.ink, transparent: true, opacity, depthWrite: false })
  );

/**
 * One course on stage: the player's Wob, ghosts, camera, and the fixed-step
 * loop that records inputs. The recorded inputs are the run; the server
 * replays them to get the official time.
 */
export class Run {
  phase: Phase = 'idle';
  body: Body;
  private prev = { x: 0, y: 0, z: 0 };
  private inputs: Input[] = [];
  private acc = 0;
  private events = 0;
  private countdown = 0;
  private lastCount = 0;
  private readonly course: CourseView;
  private readonly wob: Wob;
  private readonly shadow = blob(0.28);
  private ghosts: GhostRunner[] = [];
  private camYaw = 0;
  private camOffset = 0;
  private readonly camPos = new THREE.Vector3();
  private readonly camLook = new THREE.Vector3();
  private orbit = 0;
  startCheckpoint = -1;
  /** Wardrobe close-up instead of the follow camera. */
  closeUp = false;
  /** Dev only (`?bot`): something other than the player drives the run, for filmstrip captures. */
  autopilot: ((world: World, body: Body) => Input) | null = null;
  /** Tick each checkpoint was reached on this run, for splits. */
  splits: number[] = [];
  private readonly effects: Effects;
  private fly = 0;
  private flyCam: THREE.CatmullRomCurve3 | null = null;
  private flyLook: THREE.CatmullRomCurve3 | null = null;
  private countdownAfterFly = 0;
  private nearAt = -1;
  private nearHits = 0;
  private nearFalls = 0;
  private nearQuietUntil = 0;
  /** Seconds of hitstop left: the sim pauses for a beat on a knock. Ranked time is in ticks, so this costs nothing. */
  private freeze = 0;
  /** Camera pull-in when the course is between the camera and the Wob, 0-1 of the full distance. */
  private camReach = 1;
  private fovKick = 0;
  private summitOrbit = 0;
  private floorY = 0;

  constructor(
    private readonly stage: Stage,
    readonly world: World,
    look: Look,
    night: boolean,
    private readonly labels: HTMLElement,
    private hooks: RunHooks = {}
  ) {
    stage.setNight(night);
    this.course = new CourseView(world, night);
    stage.scene.add(this.course.group);
    this.wob = new Wob(look);
    this.effects = new Effects(stage.scene, reducedMotion());
    stage.scene.add(this.wob.root, this.shadow);
    this.shadow.rotation.x = -Math.PI / 2;
    this.body = spawnBody(world);
    this.reset();
  }

  setLook(look: Look): void {
    this.wob.setLook(look);
  }

  cheer(): void {
    this.wob.cheer();
  }

  setHooks(hooks: RunHooks): void {
    this.hooks = hooks;
  }

  /** Back to the start, showing the idle view. `at` starts from a checkpoint (practice only). */
  reset(at = -1): void {
    this.body = spawnBody(this.world);
    this.startCheckpoint = at;
    if (at >= 0) placeAt(this.world, this.body, at);
    this.prev = { x: this.body.x, y: this.body.y, z: this.body.z };
    this.inputs = [];
    this.splits = [];
    this.nearAt = -1;
    this.nearQuietUntil = 0;
    this.acc = 0;
    this.phase = 'idle';
    for (const g of this.ghosts) {
      g.body = spawnBody(this.world);
      g.prev = { x: g.body.x, y: g.body.y, z: g.body.z };
    }
    const seg = segmentAt(this.world, this.body.x, this.body.z);
    this.camYaw = ((seg?.heading ?? 0) * Math.PI) / 2;
    this.camOffset = 0;
    this.snapCamera();
  }

  setGhosts(list: Ghost[]): void {
    for (const g of this.ghosts) {
      this.stage.scene.remove(g.wob.root);
      g.label.remove();
    }
    this.ghosts = [];
    for (const ghost of list.slice(0, innerWidth < 600 ? 5 : 8)) {
      const inputs = decodeReplay(ghost.replay);
      if (!inputs) continue;
      const wob = new Wob(ghost.look, true);
      this.stage.scene.add(wob.root);
      const label = document.createElement('span');
      label.className = 'tag';
      // The ghost's owner, by their Reddit avatar when Reddit has one. A broken image just drops out.
      if (ghost.snoo) {
        const img = document.createElement('img');
        img.src = ghost.snoo;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.decoding = 'async';
        img.addEventListener('error', () => img.remove(), { once: true });
        label.append(img);
      }
      label.append(ghost.label ? `${ghost.name} · ${ghost.label}` : ghost.name);
      this.labels.append(label);
      const body = spawnBody(this.world);
      this.ghosts.push({ body, inputs, wob, label, prev: { x: body.x, y: body.y, z: body.z }, events: 0 });
    }
  }

  get ghostCount(): number {
    return this.ghosts.length;
  }

  /** Countdown, then go. `seconds` lets rooms line up on a shared server time. */
  start(seconds = 2.4, flyover = false): void {
    this.reset(this.startCheckpoint);
    this.phase = 'countdown';
    this.countdown = seconds;
    this.lastCount = Math.ceil(seconds);
    if (flyover && !reducedMotion()) {
      // A sweep from the start pad up to the summit, then back for the countdown.
      // Above and to one side of the course, looking a little ahead along it.
      const pos: THREE.Vector3[] = [];
      const look: THREE.Vector3[] = [];
      for (const s of this.world.segments) {
        const fx = Math.sin((s.heading * Math.PI) / 2);
        const fz = Math.cos((s.heading * Math.PI) / 2);
        pos.push(new THREE.Vector3(s.c.x - fx * 9 + fz * 7, s.c.y + 9, s.c.z - fz * 9 - fx * 7));
        look.push(new THREE.Vector3(s.c.x + fx * 4, s.c.y, s.c.z + fz * 4));
      }
      this.flyCam = pos.length > 1 ? new THREE.CatmullRomCurve3(pos, false, 'centripetal') : null;
      this.flyLook = look.length > 1 ? new THREE.CatmullRomCurve3(look, false, 'centripetal') : null;
      this.phase = 'flyover';
      this.fly = 0;
      this.countdownAfterFly = seconds;
    }
  }

  /**
   * Plays someone's recorded run from `from`: the course is stepped silently up to there,
   * then the run's own inputs drive the Wob. Used for Fail of the day.
   */
  playRecording(inputs: readonly Input[], from: number): void {
    this.reset(-1);
    for (let i = 0; i < from && i < inputs.length; i++) step(this.world, this.body, inputs[i]!);
    this.prev = { x: this.body.x, y: this.body.y, z: this.body.z };
    this.autopilot = (_world, body) => inputs[body.tick] ?? NO_INPUT;
    this.phase = 'running';
    const seg = segmentAt(this.world, this.body.x, this.body.z);
    this.camYaw = ((seg?.heading ?? 0) * Math.PI) / 2;
    this.snapCamera();
  }

  /** Any input skips the flyover. */
  skipFlyover(): void {
    if (this.phase !== 'flyover') return;
    this.phase = 'countdown';
    this.countdown = this.countdownAfterFly;
    this.lastCount = Math.ceil(this.countdown);
    this.snapCamera();
  }

  get flying(): boolean {
    return this.phase === 'flyover';
  }

  /** Practice from a checkpoint never counts; the server would reject it anyway. */
  get practice(): boolean {
    return this.startCheckpoint >= 0;
  }

  private toInput(c: Controls): Input {
    const len = Math.min(1, Math.hypot(c.x, c.y));
    if (len === 0) return { ...NO_INPUT, jump: c.jump, dive: c.dive };
    const fx = Math.sin(this.camYaw + this.camOffset);
    const fz = Math.cos(this.camYaw + this.camOffset);
    const wx = fx * c.y - fz * c.x;
    const wz = fz * c.y + fx * c.x;
    const dir = Math.round((Math.atan2(wz, wx) / (Math.PI * 2)) * DIRECTIONS) & (DIRECTIONS - 1);
    return { dir, mag: Math.max(1, Math.round(len * 7)), jump: c.jump, dive: c.dive };
  }

  private sounds(ev: number): void {
    if (ev & EV.jump) play('jump');
    if (ev & EV.land) play('land');
    if (ev & EV.bounce) play('bounce');
    if (ev & EV.hit) play('hit');
    if (ev & EV.door) play('door');
    if (ev & EV.fall) play('fall');
    if (ev & EV.checkpoint) play('checkpoint');
  }

  frame(dt: number, c: Controls | null): void {
    if (c) this.camOffset -= c.look * 0.006;
    if (!c?.look) this.camOffset *= 1 - Math.min(1, dt * 0.6);

    if (this.phase === 'flyover') {
      this.fly += dt / Math.min(5.5, 2.6 + this.world.segments.length * 0.22);
      if (this.fly >= 1) this.skipFlyover();
    }

    if (this.phase === 'countdown') {
      this.countdown -= dt;
      const n = Math.ceil(this.countdown);
      if (n !== this.lastCount && n > 0) {
        this.lastCount = n;
        play('tick');
        this.hooks.onCountdown?.(n);
      }
      if (this.countdown <= 0) {
        this.phase = 'running';
        play('go');
        this.hooks.onGo?.();
      }
    }

    if (this.freeze > 0) this.freeze -= dt;
    else if (this.phase === 'running' || this.phase === 'done') {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= DT && steps < 6) {
        const input =
          this.phase !== 'running' ? NO_INPUT : this.autopilot ? this.autopilot(this.world, this.body) : c ? this.toInput(c) : NO_INPUT;
        this.prev = { x: this.body.x, y: this.body.y, z: this.body.z };
        step(this.world, this.body, input);
        if (this.phase === 'running') this.inputs.push(input);
        const ev = this.body.events;
        this.events |= ev;
        this.sounds(ev);
        if (ev & EV.respawn) this.prev = { x: this.body.x, y: this.body.y, z: this.body.z };
        if (ev & EV.checkpoint) {
          this.splits[this.body.checkpoint] = this.body.tick;
          this.hooks.onCheckpoint?.(this.body.checkpoint, this.world.checkpoints.length);
        }
        this.juice(ev);
        if (ev & EV.hit && !reducedMotion()) {
          this.freeze = 0.075;
          this.acc = 0;
        }
        this.checkNearMiss();
        if (ev & EV.fall) this.hooks.onFall?.();
        if (ev & EV.summit && this.phase === 'running') {
          this.phase = 'done';
          this.summitOrbit = 0;
          if (!reducedMotion()) this.freeze = 0.12;
          play('summit');
          this.course.celebrate(this.world.summit.c, reducedMotion());
          this.hooks.onSummit?.(this.body.summitAt, encodeReplay(this.inputs), this.body);
        }
        for (const g of this.ghosts) {
          g.prev = { x: g.body.x, y: g.body.y, z: g.body.z };
          step(this.world, g.body, g.inputs[g.body.tick] ?? NO_INPUT);
          g.events |= g.body.events;
        }
        this.acc -= DT;
        steps++;
      }
      if (steps === 6) this.acc = 0;
    }

    const a = this.acc / DT;
    const b = this.body;
    const x = this.prev.x + (b.x - this.prev.x) * a;
    const y = this.prev.y + (b.y - this.prev.y) * a;
    const z = this.prev.z + (b.z - this.prev.z) * a;
    const tick = b.tick + a;

    this.course.update(tick, b.checkpoint, b.marks, { x, y, z }, dt);
    this.effects.update(dt);
    this.wob.update(b, x, y, z, this.events, dt);
    this.events = 0;

    const ground = groundBelow(this.world, tick, x, y + 0.05, z, b.marks);
    this.shadow.visible = ground !== null && this.wob.root.visible;
    if (ground !== null) {
      this.shadow.position.set(x, ground + 0.02, z);
      this.shadow.scale.setScalar(Math.max(0.45, 1 - (y - ground) * 0.08));
    }

    for (const g of this.ghosts) {
      const gx = g.prev.x + (g.body.x - g.prev.x) * a;
      const gy = g.prev.y + (g.body.y - g.prev.y) * a;
      const gz = g.prev.z + (g.body.z - g.prev.z) * a;
      g.wob.update(g.body, gx, gy, gz, g.events, dt);
      g.events = 0;
      // A ghost right by the lens would fill the screen with a see-through blob: let it pass unseen.
      const nearLens = this.stage.camera.position.distanceTo(g.wob.root.position) < 4.8;
      const visible = this.phase !== 'idle' && g.wob.root.visible && !nearLens;
      g.wob.root.visible = visible;
      const p = visible ? this.stage.project(gx, gy + 1.5, gz) : null;
      const gap = Math.hypot(gx - x, gz - z, gy - y);
      // Tags of ghosts right on top of the player would only clutter.
      const far = gap > 30 || gap < 1.6;
      if (p && !far) {
        g.label.hidden = false;
        g.label.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
      } else g.label.hidden = true;
    }

    this.updateCamera(x, y, z, dt);
  }

  /** Dust, shakes and puffs from this tick's events. */
  private juice(ev: number): void {
    const b = this.body;
    if (ev & EV.land && b.impact > 7) this.effects.puff(b.x, b.y, b.z, b.impact > 14 ? 8 : 5, 1.2 + b.impact * 0.05);
    if (ev & EV.bounce) this.effects.puff(b.x, b.y, b.z, 8, 2.4, 1.2);
    if (ev & EV.dive) this.effects.puff(b.x, b.y + 0.3, b.z, 4, 0.8, 0.7);
    if (ev & EV.respawn) this.effects.puff(b.x, b.y, b.z, 7, 1.8);
    if (ev & EV.door) this.effects.puff(b.x + b.fx * 0.6, b.y + 0.8, b.z + b.fz * 0.6, 8, 2.2, 1.3);
    if (ev & EV.hit) this.effects.jolt(0.75);
    if (ev & EV.dive) this.fovKick = Math.max(this.fovKick, 6);
    if (ev & EV.bounce) this.fovKick = Math.max(this.fovKick, 5);
    if (b.slide > 0 && b.tick % 5 === 0) this.effects.puff(b.x, b.y, b.z, 2, 0.6, 0.6);
  }

  /** A bar or hammer passed very close without touching: worth a 'Close one'. */
  private checkNearMiss(): void {
    const b = this.body;
    if (this.phase !== 'running' || b.respawn > 0) return;
    if (this.nearAt < 0) {
      if (b.tick >= this.nearQuietUntil && b.stun === 0 && brushedDanger(this.world, b, b.tick, 0.4)) {
        this.nearAt = b.tick;
        this.nearHits = b.hits;
        this.nearFalls = b.falls;
      }
    } else if (b.tick - this.nearAt >= 18) {
      if (b.hits === this.nearHits && b.respawn === 0 && b.falls === this.nearFalls) this.hooks.onNearMiss?.();
      this.nearAt = -1;
      this.nearQuietUntil = b.tick + 300;
    } else if (b.hits !== this.nearHits) {
      this.nearAt = -1;
      this.nearQuietUntil = b.tick + 120;
    }
  }

  private cameraTarget(x: number, y: number, z: number) {
    // Portrait screens are narrow, so the camera sits a little higher rather than further back:
    // the Wob stays big and more of the climb ahead is in view.
    const portrait = innerWidth < innerHeight;
    const dist = view.distance * (portrait ? 0.98 : 1) * this.camReach;
    const height = view.height * (portrait ? 1.08 : 1) * (0.55 + 0.45 * this.camReach);
    const yaw = this.camYaw + this.camOffset;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    return {
      pos: new THREE.Vector3(x - fx * dist, y + height, z - fz * dist),
      look: new THREE.Vector3(x + fx * 3.4, y + 0.9, z + fz * 3.4),
    };
  }

  /**
   * How far along the line from the Wob to the wanted camera spot the course stays clear, 0-1.
   * Only solid, still boxes count: pulling in for every swinging hammer would make the camera twitch.
   */
  private clearance(x: number, y: number, z: number, tick: number): number {
    const yaw = this.camYaw + this.camOffset;
    const portrait = innerWidth < innerHeight;
    const ox = x;
    const oy = y + 0.9;
    const oz = z;
    const reach = view.distance * (portrait ? 0.98 : 1);
    const d = [-Math.sin(yaw) * reach, view.height * (portrait ? 1.08 : 1) - 0.9, -Math.cos(yaw) * reach];
    const o = [ox, oy, oz];
    const pad = 0.3;
    let best = 1;
    const boxes = this.world.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!;
      if (b.move || b.knock || b.fall || b.door) continue;
      if (isGone(b, i, this.body.marks, tick)) continue;
      const c = [b.c.x, b.c.y, b.c.z];
      const hs = [b.h.x + pad, b.h.y + pad, b.h.z + pad];
      let t0 = 0;
      let t1 = best;
      let hit = true;
      for (let k = 0; k < 3 && hit; k++) {
        const dk = d[k]!;
        const ok = o[k]!;
        const lo = c[k]! - hs[k]!;
        const hi = c[k]! + hs[k]!;
        if (Math.abs(dk) < 1e-6) {
          if (ok < lo || ok > hi) hit = false;
          continue;
        }
        let a = (lo - ok) / dk;
        let e = (hi - ok) / dk;
        if (a > e) [a, e] = [e, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, e);
        if (t0 > t1) hit = false;
      }
      // The floor under the Wob starts at 0 and never blocks the view: skip it.
      if (hit && t0 > 0.04) best = Math.min(best, t0);
    }
    return Math.max(0.3, best * 0.92);
  }

  private snapCamera(): void {
    this.camReach = 1;
    this.floorY = this.body.y;
    const t = this.cameraTarget(this.body.x, this.body.y, this.body.z);
    this.camPos.copy(t.pos);
    this.camLook.copy(t.look);
  }

  private updateCamera(x: number, y: number, z: number, dt: number): void {
    const cam = this.stage.camera;
    if (this.closeUp) {
      this.wardrobeCamera();
      return;
    }
    if (this.phase === 'flyover' && this.flyCam && this.flyLook) {
      // Eased at both ends, so the sweep starts and lands gently.
      const f = Math.min(1, this.fly);
      const t = f * f * (3 - 2 * f);
      cam.position.copy(this.flyCam.getPointAt(t));
      cam.lookAt(this.flyLook.getPointAt(Math.min(1, t + 0.04)));
      return;
    }
    if (this.phase === 'idle') {
      // On the start pad, looking back at the Wob with today's climb rising behind it.
      this.orbit += dt;
      // The camera is behind the start, the Wob turns round to face it, and the course climbs away behind.
      const sway = Math.sin(this.orbit * 0.25) * 0.3;
      const yaw = this.camYaw + 0.38 + sway;
      const r = innerWidth < innerHeight ? 6.4 : 5.6;
      cam.position.set(x - Math.sin(yaw) * r, y + 1.7, z - Math.cos(yaw) * r);
      cam.lookAt(x + Math.sin(this.camYaw) * 0.8, y + 1.5, z + Math.cos(this.camYaw) * 0.8);
      this.wob.faceToward(cam.position.x, cam.position.z);
      return;
    }
    if (this.phase === 'done' && this.body.respawn === 0) {
      // Swing round to the front of the Wob for the summit wave.
      this.summitOrbit = Math.min(1, this.summitOrbit + dt * 0.9);
      const e = 1 - Math.pow(1 - this.summitOrbit, 3);
      const yaw = this.camYaw + Math.PI * e * 0.82;
      // Phones show the Wob in the strip above the card, so it ends further away there.
      const end = innerWidth < innerHeight ? 7.4 : 4.4;
      const r = 7.6 + (end - 7.6) * e;
      const want = new THREE.Vector3(x - Math.sin(yaw) * r, y + 3.6 - 1.8 * e, z - Math.cos(yaw) * r);
      const k = 1 - Math.exp(-dt * 6);
      this.camPos.lerp(want, k);
      this.camLook.lerp(new THREE.Vector3(x, y + 0.9, z), k);
      cam.position.copy(this.camPos);
      cam.lookAt(this.camLook);
      this.stage.kick(0);
      return;
    }
    // Turn with the course.
    const seg = segmentAt(this.world, x, z);
    if (seg) {
      const want = (seg.heading * Math.PI) / 2;
      let d = want - this.camYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      this.camYaw += d * Math.min(1, dt * 2.2);
    }
    if (this.body.respawn === 1) this.snapCamera();
    // Falling off: hold the camera at the last floor's height and look down at the Wob.
    if (this.body.ground >= 0) this.floorY = y;
    const falling = this.body.ground < 0 && y < this.floorY - 0.8 && this.body.vy < 0;
    if (this.body.respawn === 0) {
      // Pull in fast when the course gets in the way, ease back out slowly.
      const reach = this.clearance(x, y, z, this.body.tick);
      this.camReach += (reach - this.camReach) * Math.min(1, dt * (reach < this.camReach ? 14 : 2.5));
      const t = this.cameraTarget(x, y, z);
      if (falling) {
        t.pos.y = Math.max(t.pos.y, this.floorY + view.height);
        t.pos.x = this.camPos.x;
        t.pos.z = this.camPos.z;
      }
      const k = 1 - Math.exp(-dt * 7);
      const ky = 1 - Math.exp(-dt * 3.5);
      this.camPos.x += (t.pos.x - this.camPos.x) * k;
      this.camPos.z += (t.pos.z - this.camPos.z) * k;
      this.camPos.y += (t.pos.y - this.camPos.y) * ky;
      this.camLook.x += (t.look.x - this.camLook.x) * k;
      this.camLook.z += (t.look.z - this.camLook.z) * k;
      this.camLook.y += (t.look.y - this.camLook.y) * ky;
    }
    cam.position.copy(this.camPos).add(this.effects.offset);
    cam.lookAt(this.camLook);
    this.fovKick = Math.max(0, this.fovKick - dt * 14);
    this.stage.kick(this.fovKick);
  }

  /** Close-up of the Wob for the wardrobe. */
  wardrobeCamera(): void {
    const b = this.body;
    const cam = this.stage.camera;
    const [fx, fz] = [Math.sin(this.camYaw), Math.cos(this.camYaw)];
    // In front of the Wob, facing it; further back on phones so a tall hat still fits.
    const r = innerWidth < innerHeight ? 4.8 : 3.6;
    cam.position.set(b.x + fx * r, b.y + 1.25, b.z + fz * r);
    cam.lookAt(b.x, b.y + 0.75, b.z);
    this.wob.root.rotation.y = this.camYaw + Math.sin(performance.now() / 1400) * 0.5;
  }

  get climbed(): number {
    const top = this.world.summit.c.y - this.world.summit.h.y;
    return Math.max(0, Math.min(1, (this.body.y - this.world.spawn.y) / (top - this.world.spawn.y)));
  }

  dispose(): void {
    this.setGhosts([]);
    this.stage.scene.remove(this.course.group, this.wob.root, this.shadow);
    this.effects.dispose(this.stage.scene);
    this.course.dispose();
  }
}
