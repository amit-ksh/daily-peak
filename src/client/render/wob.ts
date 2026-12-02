import * as THREE from 'three';
import { colorHex, type Look } from '../../shared/looks';
import { EV, type Body } from '../../shared/sim/step';
import { T } from '../../shared/sim/tuning';
import { PALETTE, stripes, toon } from './toon';

const INK = new THREE.MeshBasicMaterial({ color: PALETTE.ink, side: THREE.BackSide });
const EYE = new THREE.MeshBasicMaterial({ color: '#1c1626' });
const SHINE = new THREE.MeshBasicMaterial({ color: '#ffffff' });
/**
 * Silhouette for when scenery hides the Wob. It is drawn first and only where something is in front;
 * the Wob's own meshes draw after it (higher render order) and cover it wherever the Wob is visible.
 */
const XRAY = new THREE.MeshBasicMaterial({
  color: '#4a3d63',
  depthWrite: false,
  depthFunc: THREE.GreaterDepth,
});

function buildHat(id: string): THREE.Object3D | null {
  const g = new THREE.Group();
  switch (id) {
    case 'beanie': {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.33, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), toon('#e8578c'));
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.06, 6, 18), toon('#fff3dc'));
      band.rotation.x = Math.PI / 2;
      const pom = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), toon('#fff3dc'));
      pom.position.y = 0.34;
      g.add(cap, band, pom);
      g.position.y = -0.06;
      break;
    }
    case 'party': {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.42, 16), toon('#ffffff', stripes('#5aa9ff', '#ffd34d', 2)));
      cone.position.y = 0.2;
      const pom = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), toon('#e8578c'));
      pom.position.y = 0.43;
      g.add(cone, pom);
      g.rotation.z = 0.25;
      g.position.x = 0.1;
      break;
    }
    case 'cone': {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.42), toon('#f07a3a'));
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.45, 14), toon('#ffffff', stripes('#f07a3a', '#fff3dc', 1)));
      cone.position.y = 0.24;
      g.add(base, cone);
      break;
    }
    case 'phones': {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.035, 6, 20, Math.PI), toon('#2a2238'));
      band.position.y = -0.2;
      const capGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.09, 14);
      for (const side of [-1, 1]) {
        const cup = new THREE.Mesh(capGeo, toon('#ef5b5b'));
        cup.rotation.z = Math.PI / 2;
        cup.position.set(side * 0.42, -0.22, 0);
        g.add(cup);
      }
      g.add(band);
      break;
    }
    case 'crown': {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.14, 12, 1, true), toon('#ffd34d'));
      ring.material.side = THREE.DoubleSide;
      g.add(ring);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.12, 4), toon('#ffd34d'));
        tip.position.set(Math.cos(a) * 0.19, 0.12, Math.sin(a) * 0.19);
        g.add(tip);
      }
      g.position.y = 0.02;
      break;
    }
    default:
      return null;
  }
  return g;
}

/**
 * The Wob: a round egg with stubby feet, big eyes and one sprout on top.
 * Built from primitives; the charm is in the motion below, not the mesh.
 * Local +z is the front. The group origin is between the feet.
 */
export class Wob {
  readonly root = new THREE.Group();
  private readonly lean = new THREE.Group();
  private readonly squash = new THREE.Group();
  private readonly bodyMat: THREE.MeshToonMaterial;
  private readonly footMat: THREE.MeshToonMaterial;
  private readonly footL: THREE.Mesh;
  private readonly footR: THREE.Mesh;
  private readonly armL: THREE.Group;
  private readonly armR: THREE.Group;
  private readonly eyes: THREE.Group[] = [];
  private readonly brows: THREE.Mesh[] = [];
  private readonly smile: THREE.Mesh;
  private readonly sprout = new THREE.Group();
  private readonly hatSlot = new THREE.Group();
  private readonly outline: THREE.Mesh;
  private face = 'happy';

  private heading = 0;
  private stretch = 1;
  private stretchVel = 0;
  private stride = 0;
  private sproutTilt = 0;
  private sproutVel = 0;
  private blinkIn = 2 + Math.random() * 2;
  private tumble = 0;
  private pop = 1;
  private lastVy = 0;
  private wave = 0;
  private bank = 0;

  constructor(look: Look, readonly ghost = false) {
    this.bodyMat = toon(colorHex(look.color));
    this.footMat = toon(new THREE.Color(colorHex(look.color)).multiplyScalar(0.72));
    this.root.add(this.lean);
    this.lean.add(this.squash);

    const egg = new THREE.SphereGeometry(0.42, 28, 20);
    const body = new THREE.Mesh(egg, this.bodyMat);
    body.scale.set(1, 1.12, 0.96);
    body.position.y = 0.54;
    this.outline = new THREE.Mesh(egg, INK);
    this.outline.scale.copy(body.scale).multiplyScalar(1.07);
    this.outline.position.copy(body.position);
    this.squash.add(this.outline, body);
    if (!ghost) {
      const xray = new THREE.Mesh(egg, XRAY);
      xray.scale.copy(body.scale);
      xray.position.copy(body.position);
      xray.renderOrder = 5;
      this.squash.add(xray);
    }

    // Face: glossy eyes with a highlight, blush, a small smile.
    const eyeGeo = new THREE.SphereGeometry(0.07, 14, 10);
    for (const side of [-1, 1]) {
      const eye = new THREE.Group();
      const ball = new THREE.Mesh(eyeGeo, EYE);
      ball.scale.set(0.85, 1.25, 0.5);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), SHINE);
      shine.position.set(0.02, 0.035, 0.03);
      eye.add(ball, shine);
      eye.position.set(side * 0.14, 0.64, 0.385);
      eye.rotation.y = side * 0.3;
      this.squash.add(eye);
      this.eyes.push(eye);

      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.022, 0.02), EYE);
      brow.position.set(side * 0.14, 0.76, 0.37);
      brow.rotation.z = side * -0.35;
      brow.visible = false;
      this.squash.add(brow);
      this.brows.push(brow);

      const blush = new THREE.Mesh(
        new THREE.CircleGeometry(0.055, 16),
        new THREE.MeshBasicMaterial({ color: '#ff9bb0', transparent: true, opacity: 0.85 })
      );
      blush.position.set(side * 0.255, 0.53, 0.33);
      blush.lookAt(side * 0.255 * 3, 0.53, 0.33 * 3);
      this.squash.add(blush);
    }
    this.smile = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.013, 6, 14, Math.PI), EYE);
    this.smile.position.set(0, 0.55, 0.41);
    this.smile.rotation.z = Math.PI;
    this.squash.add(this.smile);

    // Sprout: a stem and two leaves that lag behind the body's motion.
    const leafMat = toon(PALETTE.leaf);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.2, 6), leafMat);
    stem.position.y = 0.1;
    this.sprout.add(stem);
    const leafGeo = new THREE.SphereGeometry(0.075, 12, 8);
    for (const side of [-1, 1]) {
      const leaf = new THREE.Mesh(leafGeo, leafMat);
      leaf.scale.set(1.7, 0.32, 0.85);
      leaf.position.set(side * 0.1, 0.2, 0);
      leaf.rotation.z = side * 0.45;
      this.sprout.add(leaf);
    }
    this.sprout.position.y = 0.99;
    this.squash.add(this.sprout);
    this.hatSlot.position.y = 0.98;
    this.squash.add(this.hatSlot);

    // Stubby feet and arms.
    const footGeo = new THREE.SphereGeometry(0.12, 12, 8);
    this.footL = new THREE.Mesh(footGeo, this.footMat);
    this.footR = new THREE.Mesh(footGeo, this.footMat);
    for (const [foot, side] of [
      [this.footL, -1],
      [this.footR, 1],
    ] as const) {
      foot.scale.set(1, 0.62, 1.35);
      foot.position.set(side * 0.17, 0.07, 0.04);
      this.lean.add(foot);
    }
    const armGeo = new THREE.CapsuleGeometry(0.065, 0.14, 4, 8);
    const makeArm = (side: number) => {
      const pivot = new THREE.Group();
      const arm = new THREE.Mesh(armGeo, this.bodyMat);
      arm.position.y = -0.11;
      pivot.add(arm);
      pivot.position.set(side * 0.4, 0.58, 0);
      this.squash.add(pivot);
      return pivot;
    };
    this.armL = makeArm(-1);
    this.armR = makeArm(1);

    this.setLook(look);
    if (!ghost) {
      this.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material !== XRAY) o.renderOrder = 10;
      });
    }
    if (ghost) {
      this.outline.visible = false;
      this.root.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material !== XRAY) {
          const m = (o.material as THREE.Material).clone();
          m.transparent = true;
          m.opacity = 0.42;
          m.depthWrite = false;
          o.material = m;
          o.renderOrder = 2;
        }
      });
    }
  }

  setLook(look: Look): void {
    this.bodyMat.color.set(colorHex(look.color));
    this.footMat.color.set(colorHex(look.color)).multiplyScalar(0.72);
    // A little self-light in its own colour: the Wob is the brightest thing on screen, even in shade.
    this.bodyMat.emissive.set(colorHex(look.color));
    this.bodyMat.emissiveIntensity = 0.28;
    this.footMat.emissive.copy(this.footMat.color);
    this.footMat.emissiveIntensity = 0.2;
    this.hatSlot.clear();
    const hat = buildHat(look.hat);
    if (hat) {
      if (!this.ghost) hat.traverse((o) => (o.renderOrder = 10));
      this.hatSlot.add(hat);
    }
    this.sprout.visible = !hat || look.hat === 'phones';
    this.face = look.face;
    for (const brow of this.brows) brow.visible = look.face === 'brave';
    this.smile.scale.set(look.face === 'brave' ? 1.2 : 1, look.face === 'brave' ? 0.35 : 1, 1);
  }

  /** Turn to look at a point on the ground, e.g. the camera on the home screen. */
  faceToward(x: number, z: number): void {
    this.heading = Math.atan2(x - this.root.position.x, z - this.root.position.z);
    this.root.rotation.y = this.heading;
  }

  /** Wave at the camera, on the summit and in the wardrobe. */
  cheer(): void {
    this.wave = 2.2;
  }

  /** Called once per rendered frame with the interpolated position. */
  update(b: Body, x: number, y: number, z: number, events: number, dt: number): void {
    this.root.position.set(x, y, z);
    const speed = Math.hypot(b.vx, b.vz);
    const grounded = b.ground >= 0;

    // Turn toward the facing, quickly but not instantly.
    const want = Math.atan2(b.fx, b.fz);
    let turn = want - this.heading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    const turned = turn * Math.min(1, dt * 16);
    this.heading += turned;
    this.root.rotation.y = this.heading;
    // Bank into turns when running fast, like leaning on a corner.
    const bankTarget = grounded ? Math.max(-0.3, Math.min(0.3, (-turned / Math.max(dt, 1e-3)) * 0.022 * Math.min(1, speed / T.runSpeed))) : 0;
    this.bank += (bankTarget - this.bank) * Math.min(1, dt * 10);

    // Squash and stretch on a spring.
    if (events & EV.jump) this.stretch = 1.22;
    if (events & EV.bounce) this.stretch = 1.32;
    if (events & EV.land) this.stretch = Math.max(0.62, 1 - b.impact / 45);
    if (events & EV.respawn) this.pop = 0;
    if (events & EV.summit) this.cheer();
    // Small fixed steps: one big step after a slow frame would make the spring blow up.
    for (let left = Math.min(dt, 0.25); left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      this.stretchVel += ((1 - this.stretch) * 260 - this.stretchVel * 16) * h;
      this.stretch += this.stretchVel * h;
    }
    this.stretch = Math.min(1.5, Math.max(0.5, this.stretch));
    this.pop = Math.min(1, this.pop + dt * 5);
    const popScale = this.pop < 1 ? 1 + Math.sin(this.pop * Math.PI) * 0.25 : 1;
    const sq = Math.max(0.5, this.stretch);
    this.squash.scale.set(popScale / Math.sqrt(sq), popScale * sq, popScale / Math.sqrt(sq));

    // Lean into speed, flop forward on a dive, tumble when knocked.
    const diving = b.diving || b.slide > 0;
    if (events & EV.hit) this.tumble = 1;
    this.tumble = Math.max(0, this.tumble - dt / (T.stunTicks / 60));
    const leanTarget = diving ? 1.25 : grounded ? Math.min(speed / T.runSpeed, 1) * 0.16 : -0.08;
    this.lean.rotation.x += (leanTarget - this.lean.rotation.x) * Math.min(1, dt * 14);
    this.lean.rotation.z = this.tumble > 0 ? (1 - this.tumble) * Math.PI * 2 : this.bank;
    this.lean.position.y = diving ? 0.18 : 0;

    // Feet patter with speed; tucked in the air.
    this.stride += speed * dt * 2.6;
    if (grounded && speed > 0.3) {
      const s = Math.sin(this.stride);
      this.footL.position.z = 0.04 + s * 0.16;
      this.footR.position.z = 0.04 - s * 0.16;
      this.footL.position.y = 0.07 + Math.max(0, -s) * 0.09;
      this.footR.position.y = 0.07 + Math.max(0, s) * 0.09;
      this.squash.position.y = Math.abs(Math.cos(this.stride)) * 0.045;
    } else {
      const tuck = grounded ? 0 : 0.06;
      this.footL.position.set(-0.17, 0.07 + tuck, 0.04);
      this.footR.position.set(0.17, 0.07 + tuck, 0.04);
      this.squash.position.y = grounded ? Math.sin(performance.now() / 420) * 0.012 : 0;
    }

    // Arms: swing when running, flail up in the air, forward on a dive, wave when cheering.
    let armL: number;
    let armR: number;
    let spreadL: number;
    let spreadR: number;
    this.wave = Math.max(0, this.wave - dt);
    if (this.wave > 0 && grounded) {
      armL = 0;
      spreadL = 0.35;
      armR = 0;
      spreadR = 2.5 + Math.sin(performance.now() / 90) * 0.45;
    } else if (diving) {
      armL = armR = -2.6;
      spreadL = spreadR = 0.3;
    } else if (!grounded) {
      const flail = Math.sin(performance.now() / 55) * 0.35;
      armL = -0.4 + flail;
      armR = -0.4 - flail;
      spreadL = spreadR = 2.1;
    } else {
      const s = Math.sin(this.stride) * Math.min(speed / T.runSpeed, 1);
      armL = s * 0.9;
      armR = -s * 0.9;
      spreadL = spreadR = 0.35;
    }
    this.armL.rotation.set(armL, 0, -spreadL);
    this.armR.rotation.set(armR, 0, spreadR);

    // The sprout lags behind vertical motion.
    const accel = (b.vy - this.lastVy) / Math.max(dt, 1e-3);
    this.lastVy = b.vy;
    const push = Math.max(-40, Math.min(40, accel)) * 0.35;
    for (let left = Math.min(dt, 0.25); left > 0; left -= 1 / 240) {
      const h = Math.min(left, 1 / 240);
      this.sproutVel += (-this.sproutTilt * 180 - this.sproutVel * 9 + push) * h;
      this.sproutTilt += this.sproutVel * h;
    }
    this.sprout.rotation.x = Math.max(-0.9, Math.min(0.9, this.sproutTilt + speed * 0.04));

    // Blink now and then; sleepy eyes stay half shut; knocked eyes squeeze.
    this.blinkIn -= dt;
    const shut = this.blinkIn < 0.09;
    if (this.blinkIn < 0) this.blinkIn = 2 + Math.random() * 2.5;
    const open = shut || b.stun > 0 ? 0.15 : this.face === 'sleepy' ? 0.45 : 1;
    for (const eye of this.eyes) eye.scale.y = open;

    this.root.visible = b.respawn === 0 || b.respawn > T.respawnTicks - 6;
  }
}
