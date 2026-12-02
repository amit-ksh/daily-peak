import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  boxCentre,
  gustOn,
  inZone,
  sweeperAngle,
  TILE_WAIT,
  tileDrop,
  type Box,
  type Marks,
  type V3,
  type Wind,
  type World,
} from '../../shared/sim/world';
import { chevrons, dots, floorTiles, PALETTE, planks, stripes, toon, worldUV } from './toon';

const FWD: readonly [number, number][] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];

function boxGeo(box: Box, at: V3 = box.c, grow = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(box.h.x * 2 + grow, box.h.y * 2, box.h.z * 2 + grow);
  g.translate(at.x, at.y, at.z);
  return g;
}

/** Meshes for one course. Moving parts are posed from the same functions the simulation uses. */
export class CourseView {
  readonly group = new THREE.Group();
  private readonly movers: { box: Box; mesh: THREE.Object3D; rod?: THREE.Mesh; pivot?: V3 }[] = [];
  private readonly tiles: { box: Box; index: number; mesh: THREE.Mesh }[] = [];
  private readonly doors: { index: number; mesh: THREE.Mesh; fallen: number }[] = [];
  private readonly sweepers: { arm: THREE.Object3D; index: number }[] = [];
  private readonly belts: THREE.Texture[] = [];
  private readonly fans: { blades: THREE.Object3D; wind: Wind | undefined }[] = [];
  private readonly flags: THREE.Mesh[][] = [];
  private readonly flagOn = toon(PALETTE.summit);
  private readonly streaks: THREE.InstancedMesh;
  private readonly confetti: THREE.InstancedMesh;
  private confettiLife = 0;
  private readonly bits: { p: THREE.Vector3; v: THREE.Vector3; r: number }[] = [];
  private readonly dummy = new THREE.Object3D();

  constructor(
    private readonly world: World,
    night: boolean
  ) {
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const glow = (m: THREE.MeshToonMaterial, c: string) => {
      if (night) {
        m.emissive.set(c);
        m.emissiveIntensity = 0.55;
      }
      return m;
    };
    const mats = {
      rim: toon(PALETTE.floorSide),
      top: toon('#ffffff', floorTiles(PALETTE.floor, PALETTE.floorTile)),
      ring: toon(PALETTE.cream),
      slip: toon(PALETTE.slip),
      mover: glow(toon('#ffffff', stripes(PALETTE.mover, PALETTE.cream, 2)), '#7a5200'),
      danger: glow(toon('#ffffff', stripes(PALETTE.danger, PALETTE.cream, 4)), '#7a1010'),
      bounce: glow(toon(PALETTE.bounce), '#4a2aa0'),
      summit: glow(toon(PALETTE.summit), '#806000'),
      pole: toon(PALETTE.pole),
      wall: toon(PALETTE.wall),
      tile: glow(toon('#ffffff', dots(PALETTE.tile, '#c98d3a')), '#6a4000'),
      door: toon('#ffffff', planks(PALETTE.door, '#8a5a30')),
      rock: new THREE.MeshLambertMaterial({ color: PALETTE.rock, flatShading: true }),
    };

    // Static boxes are merged by material: a whole course is a handful of draw calls.
    const merged = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const add = (mat: THREE.Material, g: THREE.BufferGeometry) => {
      const list = merged.get(mat) ?? [];
      list.push(g);
      merged.set(mat, list);
    };

    world.boxes.forEach((box, index) => {
      if (box.fall) {
        const mesh = new THREE.Mesh(unit, mats.tile);
        mesh.scale.set(box.h.x * 2, box.h.y * 2, box.h.z * 2);
        mesh.position.set(box.c.x, box.c.y, box.c.z);
        this.group.add(mesh);
        this.tiles.push({ box, index, mesh });
        return;
      }
      if (box.door) {
        const mesh = new THREE.Mesh(unit, mats.door);
        mesh.scale.set(box.h.x * 2, box.h.y * 2, box.h.z * 2);
        mesh.position.set(box.c.x, box.c.y, box.c.z);
        this.group.add(mesh);
        this.doors.push({ index, mesh, fallen: 0 });
        return;
      }
      if (box.move) {
        const mesh = new THREE.Mesh(unit, box.role === 'danger' ? mats.danger : mats.mover);
        mesh.scale.set(box.h.x * 2, box.h.y * 2, box.h.z * 2);
        mesh.position.set(box.c.x, box.c.y, box.c.z);
        this.group.add(mesh);
        const entry: (typeof this.movers)[number] = { box, mesh };
        if (box.deco === 'hammer') {
          entry.pivot = { x: box.c.x, y: box.c.y + 4.0, z: box.c.z };
          entry.rod = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1, 6), mats.pole);
          this.group.add(entry.rod);
        }
        this.movers.push(entry);
        return;
      }
      if (box.belt) {
        const tex = chevrons(PALETTE.belt, '#a9c3d6');
        // Point the chevrons the way the belt runs.
        tex.center.set(0.5, 0.5);
        tex.rotation = Math.atan2(-box.belt.x, -box.belt.z) + (box.role === 'wall' ? 0 : Math.PI);
        const mesh = new THREE.Mesh(unit, box.role === 'wall' ? mats.wall : toon('#ffffff', tex));
        mesh.scale.set(box.h.x * 2, box.h.y * 2, box.h.z * 2);
        mesh.position.set(box.c.x, box.c.y, box.c.z);
        this.group.add(mesh);
        if (box.role !== 'wall') this.belts.push(tex);
        return;
      }
      switch (box.role) {
        case 'floor': {
          add(mats.rim, boxGeo(box));
          const cap = new THREE.BoxGeometry(box.h.x * 2 + 0.02, 0.12, box.h.z * 2 + 0.02);
          cap.translate(box.c.x, box.c.y + box.h.y - 0.05, box.c.z);
          if (!box.slip) worldUV(cap, 3);
          add(box.slip ? mats.slip : mats.top, cap);
          // A rock underside on the big platforms, so the course floats.
          if (box.h.x * box.h.z >= 20 && box.h.y >= 0.5) {
            const r = Math.max(box.h.x, box.h.z) * 0.95;
            const rock = new THREE.ConeGeometry(r, r * 0.9, 7);
            rock.rotateX(Math.PI);
            rock.rotateY(index);
            rock.translate(box.c.x, box.c.y - box.h.y - r * 0.45, box.c.z);
            add(mats.rock, rock);
          }
          break;
        }
        case 'bounce': {
          add(mats.bounce, boxGeo(box));
          const ring = new THREE.TorusGeometry(Math.min(box.h.x, box.h.z) * 0.62, 0.09, 6, 20);
          ring.rotateX(Math.PI / 2);
          ring.translate(box.c.x, box.c.y + box.h.y + 0.02, box.c.z);
          add(mats.ring, ring);
          break;
        }
        case 'pole':
          add(mats.pole, boxGeo(box));
          if (box.deco === 'fan') this.addFan(box);
          break;
        default:
          add(mats[box.role as 'wall' | 'summit' | 'danger'] ?? mats.wall, boxGeo(box));
      }
    });
    for (const [mat, list] of merged) {
      const geo = mergeGeometries(list);
      for (const g of list) g.dispose();
      if (geo) this.group.add(new THREE.Mesh(geo, mat));
    }

    world.sweepers.forEach((sw, index) => {
      const pivot = new THREE.Group();
      pivot.position.set(sw.x, (sw.y0 + sw.y1) / 2, sw.z);
      const thick = sw.y1 - sw.y0;
      const len = sw.double ? sw.length * 2 : sw.length;
      const bar = new THREE.Mesh(unit, mats.danger);
      bar.scale.set(len, thick, thick);
      bar.position.x = sw.double ? 0 : sw.length / 2;
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, thick + 0.2, 16), mats.pole);
      pivot.add(bar, hub);
      this.group.add(pivot);
      this.sweepers.push({ arm: pivot, index });
    });

    // Flags either side of each checkpoint; they turn gold once reached.
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.8, 6);
    const flagGeo = new THREE.BoxGeometry(0.7, 0.42, 0.04);
    const flagOff = toon(PALETTE.cream);
    for (const cp of world.checkpoints) {
      const [fx, fz] = FWD[cp.heading]!;
      const across = cp.heading % 2 === 0 ? cp.h.x : cp.h.z;
      const pair: THREE.Mesh[] = [];
      for (const side of [-1, 1]) {
        const rx = -fz * side * (across - 0.4);
        const rz = fx * side * (across - 0.4);
        const x = cp.spawn.x + rx;
        const z = cp.spawn.z + rz - fz * 0.8 - fx * 0;
        const pole = new THREE.Mesh(poleGeo, mats.pole);
        pole.position.set(x, cp.spawn.y + 0.9, z);
        const flag = new THREE.Mesh(flagGeo, flagOff);
        flag.position.set(x - (-fz * side) * 0.37, cp.spawn.y + 1.55, z - fx * side * 0.37);
        flag.rotation.y = Math.atan2(fx, fz);
        this.group.add(pole, flag);
        pair.push(flag);
      }
      this.flags.push(pair);
    }

    this.addSummitGate(mats.pole, mats.summit);
    this.addClouds();

    const streakGeo = new THREE.BoxGeometry(0.03, 0.03, 1.1);
    this.streaks = new THREE.InstancedMesh(streakGeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 }), 28);
    this.streaks.visible = false;
    this.group.add(this.streaks);

    this.confetti = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.16, 0.1),
      new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }),
      90
    );
    const colors = ['#ef5b5b', '#ffd34d', '#5aa9ff', '#4fc3a1', '#b48cf2', '#fff3dc'];
    for (let i = 0; i < 90; i++) {
      this.confetti.setColorAt(i, new THREE.Color(colors[i % colors.length]));
      this.bits.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: Math.random() * 6 });
    }
    this.confetti.visible = false;
    this.group.add(this.confetti);
  }

  private addFan(pole: Box): void {
    const wind = this.world.winds.find((w) => Math.abs(w.c.x - pole.c.x) < w.h.x + 6 && Math.abs(w.c.z - pole.c.z) < w.h.z + 6);
    const blades = new THREE.Group();
    const mat = toon(PALETTE.cream);
    for (let i = 0; i < 4; i++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.1, 0.06), mat);
      blade.position.y = 0.55;
      const arm = new THREE.Group();
      arm.rotation.z = (i * Math.PI) / 2;
      arm.add(blade);
      blades.add(arm);
    }
    const mount = new THREE.Group();
    mount.position.set(pole.c.x, pole.c.y + pole.h.y + 0.9, pole.c.z);
    if (wind) mount.rotation.y = Math.atan2(wind.x, wind.z);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 10), toon(PALETTE.pole));
    hub.rotation.x = Math.PI / 2;
    mount.add(hub, blades);
    this.group.add(mount);
    this.fans.push({ blades, wind });
  }

  /** Two posts and a chunky chevron pointing up, across the summit entrance. Our own shape. */
  private addSummitGate(ink: THREE.Material, gold: THREE.Material): void {
    const { c, h } = this.world.summit;
    const heading = this.world.segments.at(-1)?.heading ?? 0;
    const [fx, fz] = FWD[heading]!;
    const across = heading % 2 === 0 ? h.x : h.z;
    const depth = heading % 2 === 0 ? h.z : h.x;
    const base = c.y - h.y;
    const gate = new THREE.Group();
    gate.position.set(c.x - fx * (depth - 0.6), base, c.z - fz * (depth - 0.6));
    gate.rotation.y = Math.atan2(fx, fz);
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.6, 4.2, 0.6), ink);
      post.position.set(side * (across - 0.8), 2.1, 0);
      gate.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(across * 2 - 1, 0.5, 0.6), ink);
    beam.position.y = 4.1;
    const shape = new THREE.Shape();
    shape.moveTo(-2.4, 0);
    shape.lineTo(0, 1.9);
    shape.lineTo(2.4, 0);
    shape.lineTo(1.5, 0);
    shape.lineTo(0, 1.05);
    shape.lineTo(-1.5, 0);
    shape.closePath();
    const chevron = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.5, bevelEnabled: false }), gold);
    chevron.position.set(0, 4.35, -0.25);
    gate.add(beam, chevron);
    this.group.add(gate);
  }

  private addClouds(): void {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    // Toon-banded and lifted, so clouds stay white instead of turning grey underneath.
    const mat = toon(PALETTE.cloud);
    mat.emissive.set('#c9d9e8');
    mat.emissiveIntensity = 0.45;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const s of this.world.segments) {
      x0 = Math.min(x0, s.c.x - s.h.x);
      x1 = Math.max(x1, s.c.x + s.h.x);
      z0 = Math.min(z0, s.c.z - s.h.z);
      z1 = Math.max(z1, s.c.z + s.h.z);
    }
    let seed = 7;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const top = this.world.summit.c.y;
    const pieces: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 26; i++) {
      const cx = x0 - 25 + r() * (x1 - x0 + 50);
      const cz = z0 - 25 + r() * (z1 - z0 + 50);
      // Keep clouds well off the course, so they never sit between the camera and the Wob.
      if (cx > x0 - 14 && cx < x1 + 14 && cz > z0 - 14 && cz < z1 + 14) continue;
      const cy = -10 + r() * (top + 18);
      for (let j = 0; j < 3; j++) {
        const s = 1.2 + r() * 1.4;
        const g = geo.clone();
        g.scale(s * 1.4, s * 0.8, s);
        g.translate(cx + j * 1.7 - 1.7, cy + r() * 0.5, cz + r() * 0.6);
        pieces.push(g);
      }
    }
    // A sea of cloud far below, so the course reads as high up.
    const below = this.world.spawn.y - 22;
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const span = Math.max(x1 - x0, z1 - z0) / 2 + 40;
    for (let i = 0; i < 46; i++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * span;
      const s = 5 + r() * 6;
      const g = geo.clone();
      g.scale(s * 1.5, s * 0.55, s * 1.2);
      g.translate(mx + Math.cos(a) * d, below - r() * 4, mz + Math.sin(a) * d);
      pieces.push(g);
    }
    const merged = pieces.length ? mergeGeometries(pieces) : null;
    if (merged) this.group.add(new THREE.Mesh(merged, mat));
  }

  /** Confetti over the summit gate. */
  celebrate(at: V3, calm: boolean): void {
    if (calm) return;
    this.confettiLife = 3;
    this.confetti.visible = true;
    for (const b of this.bits) {
      b.p.set(at.x + (Math.random() - 0.5) * 2, at.y + 2.5, at.z + (Math.random() - 0.5) * 2);
      b.v.set((Math.random() - 0.5) * 7, 5 + Math.random() * 6, (Math.random() - 0.5) * 7);
    }
  }

  update(tick: number, reached: number, marks: Marks, player: V3, dt: number): void {
    const c: V3 = { x: 0, y: 0, z: 0 };
    for (const m of this.movers) {
      boxCentre(m.box, tick, c);
      m.mesh.position.set(c.x, c.y, c.z);
      if (m.rod && m.pivot) {
        const dx = c.x - m.pivot.x;
        const dy = c.y - m.pivot.y;
        const dz = c.z - m.pivot.z;
        const len = Math.hypot(dx, dy, dz);
        m.rod.scale.y = len;
        m.rod.position.set(m.pivot.x + dx / 2, m.pivot.y + dy / 2, m.pivot.z + dz / 2);
        m.rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-dx / len, -dy / len, -dz / len));
        m.mesh.quaternion.copy(m.rod.quaternion);
      }
    }
    for (const t of this.tiles) {
      boxCentre(t.box, tick, c, marks, t.index);
      const touched = marks[t.index];
      // Tiles shake while they wait to drop.
      const since = touched === undefined ? -1 : tick - touched;
      const shake = since >= 0 && since < TILE_WAIT ? Math.sin(tick * 2.1) * 0.05 : 0;
      t.mesh.position.set(c.x + shake, c.y, c.z - shake);
      t.mesh.visible = tileDrop(touched, tick) < 25;
    }
    for (const d of this.doors) {
      if (marks[d.index] !== undefined && d.fallen < 1) {
        d.fallen = Math.min(1, d.fallen + dt * 3);
        d.mesh.rotation.x = -d.fallen * 1.5;
        d.mesh.position.y -= dt * 2;
        if (d.fallen >= 1) d.mesh.visible = false;
      } else if (marks[d.index] === undefined && d.fallen > 0) {
        d.fallen = 0;
        d.mesh.visible = true;
        d.mesh.rotation.x = 0;
      }
    }
    for (const { arm, index } of this.sweepers) {
      // The simulation's angle runs from +x toward +z, a negative turn about y in three.js.
      arm.rotation.y = -sweeperAngle(this.world.sweepers[index]!, tick);
    }
    for (const tex of this.belts) tex.offset.y = (tex.offset.y + dt * 0.9) % 1;
    for (const fan of this.fans) fan.blades.rotation.z += dt * (fan.wind && gustOn(fan.wind, tick) ? 16 : 2);
    this.flags.forEach((pair, i) => {
      if (i <= reached) for (const flag of pair) flag.material = this.flagOn;
    });

    // Wind streaks around the player while a gust is pushing them.
    const wind = this.world.winds.find((w) => gustOn(w, tick) && inZone(w, player.x, player.y + 0.5, player.z));
    this.streaks.visible = Boolean(wind);
    if (wind) {
      const len = Math.hypot(wind.x, wind.z) || 1;
      const yaw = Math.atan2(wind.x, wind.z);
      for (let i = 0; i < 28; i++) {
        const phase = ((tick * 0.03 + i * 0.37) % 1) * 2 - 1;
        const off = ((i * 7919) % 100) / 100 - 0.5;
        const up = ((i * 104729) % 100) / 100;
        this.dummy.position.set(
          player.x + (wind.x / len) * phase * 7 + (-wind.z / len) * off * 9,
          player.y + 0.3 + up * 2.6,
          player.z + (wind.z / len) * phase * 7 + (wind.x / len) * off * 9
        );
        this.dummy.rotation.set(0, yaw, 0);
        this.dummy.updateMatrix();
        this.streaks.setMatrixAt(i, this.dummy.matrix);
      }
      this.streaks.instanceMatrix.needsUpdate = true;
    }

    if (this.confettiLife > 0) {
      this.confettiLife -= dt;
      this.bits.forEach((b, i) => {
        b.v.y -= 9 * dt;
        b.v.multiplyScalar(1 - dt * 0.8);
        b.p.addScaledVector(b.v, dt);
        b.r += dt * 8;
        this.dummy.position.copy(b.p);
        this.dummy.rotation.set(b.r, b.r * 0.7, 0);
        this.dummy.updateMatrix();
        this.confetti.setMatrixAt(i, this.dummy.matrix);
      });
      this.confetti.instanceMatrix.needsUpdate = true;
      if (this.confettiLife <= 0) this.confetti.visible = false;
    }
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
  }
}
