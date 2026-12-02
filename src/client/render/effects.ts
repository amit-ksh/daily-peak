import * as THREE from 'three';
import { HEIGHT, RADIUS } from '../../shared/sim/tuning';
import { boxCentre, sweeperDir, type V3, type World } from '../../shared/sim/world';
import type { Body } from '../../shared/sim/step';
import { PALETTE } from './toon';

const POOL = 28;

/** Dust puffs and camera shake. Purely visual; the simulation never sees them. */
export class Effects {
  private readonly puffs: THREE.InstancedMesh;
  private readonly items = Array.from({ length: POOL }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, max: 1, size: 1 }));
  private next = 0;
  private readonly dummy = new THREE.Object3D();
  private shake = 0;
  readonly offset = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    private readonly calm: boolean
  ) {
    this.puffs = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(0.16, 0),
      new THREE.MeshLambertMaterial({ color: PALETTE.cream, flatShading: true }),
      POOL
    );
    this.puffs.frustumCulled = false;
    for (let i = 0; i < POOL; i++) this.hide(i);
    scene.add(this.puffs);
  }

  private hide(i: number): void {
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    this.puffs.setMatrixAt(i, this.dummy.matrix);
  }

  /** A ring of puffs at the feet, e.g. on a hard landing. */
  puff(x: number, y: number, z: number, count: number, speed = 1.6, size = 1): void {
    for (let k = 0; k < count; k++) {
      const item = this.items[this.next]!;
      this.next = (this.next + 1) % POOL;
      const a = (k / count) * Math.PI * 2 + Math.random() * 0.5;
      item.p.set(x + Math.cos(a) * 0.25, y + 0.08, z + Math.sin(a) * 0.25);
      item.v.set(Math.cos(a) * speed, 0.6 + Math.random() * 0.5, Math.sin(a) * speed);
      item.life = item.max = 0.4 + Math.random() * 0.2;
      item.size = size * (0.8 + Math.random() * 0.5);
    }
  }

  /** A short shake when knocked. Off with reduced motion. */
  jolt(amount: number): void {
    if (!this.calm) this.shake = Math.max(this.shake, amount);
  }

  update(dt: number): void {
    this.items.forEach((item, i) => {
      if (item.life <= 0) return;
      item.life -= dt;
      if (item.life <= 0) {
        this.hide(i);
        return;
      }
      item.v.multiplyScalar(1 - dt * 4);
      item.p.addScaledVector(item.v, dt);
      const t = 1 - item.life / item.max;
      this.dummy.position.copy(item.p);
      this.dummy.scale.setScalar(item.size * Math.sin(Math.min(1, t * 1.3) * Math.PI) * (1 + t));
      this.dummy.updateMatrix();
      this.puffs.setMatrixAt(i, this.dummy.matrix);
    });
    this.puffs.instanceMatrix.needsUpdate = true;
    this.shake = Math.max(0, this.shake - dt * 1.6);
    const s = this.shake * this.shake;
    this.offset.set((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.puffs);
    this.puffs.geometry.dispose();
  }
}

/** True when a sweeper bar or a knocking box passes within `margin` of the player without touching. */
export function brushedDanger(world: World, b: Body, tick: number, margin: number): boolean {
  for (const sw of world.sweepers) {
    if (b.y + HEIGHT < sw.y0 || b.y > sw.y1) continue;
    const d = sweeperDir(sw, tick);
    const rx = b.x - sw.x;
    const rz = b.z - sw.z;
    const along = Math.max(sw.double ? -sw.length : 0, Math.min(sw.length, rx * d.x + rz * d.z));
    const dist = Math.hypot(b.x - (sw.x + d.x * along), b.z - (sw.z + d.z * along));
    const reach = RADIUS + (sw.y1 - sw.y0) * 0.5;
    if (dist < reach + margin) return true;
  }
  const c: V3 = { x: 0, y: 0, z: 0 };
  for (const box of world.boxes) {
    if (!box.knock) continue;
    boxCentre(box, tick, c);
    if (b.y >= c.y + box.h.y || b.y + HEIGHT <= c.y - box.h.y) continue;
    const dx = Math.max(0, Math.abs(b.x - c.x) - box.h.x);
    const dz = Math.max(0, Math.abs(b.z - c.z) - box.h.z);
    if (Math.hypot(dx, dz) < RADIUS + margin) return true;
  }
  return false;
}
