import * as THREE from 'three';
import { PALETTE } from './toon';

/** Renderer, scene, lights and camera. Lowers resolution if frames run slow. */
export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(58, 1, 0.1, 220);
  private readonly hemi: THREE.HemisphereLight;
  private readonly stars: THREE.Points;
  private readonly sun: THREE.DirectionalLight;
  private ratio: number;
  private slow = 0;
  private fast = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.ratio = Math.min(devicePixelRatio, 2);
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.hemi = new THREE.HemisphereLight('#fff6e0', '#9fb6c8', 1.0);
    // High and to one side: tops lit, walls facing the camera one band darker, far sides darker still.
    this.sun = new THREE.DirectionalLight('#ffffff', 2.1);
    this.sun.position.set(7, 16, 3);
    this.stars = Stage.starField();
    this.scene.add(this.hemi, this.sun, this.stars);
    this.setNight(false);
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  setNight(night: boolean): void {
    const sky = night ? PALETTE.night : PALETTE.sky;
    this.scene.background = new THREE.Color(sky);
    this.scene.fog = new THREE.Fog(sky, night ? 40 : 50, night ? 110 : 140);
    // Moonlit, not dim: cool fill, a warm lamp-like key, so cream floors stay cream.
    this.hemi.intensity = night ? 1.55 : 1.0;
    this.hemi.color.set(night ? '#b9c2ff' : '#fff6e0');
    this.hemi.groundColor.set(night ? '#5a5f96' : '#9fb6c8');
    this.sun.intensity = night ? 1.5 : 2.1;
    this.sun.color.set(night ? '#ffd9a8' : '#ffffff');
    this.stars.visible = night;
    document.body.classList.toggle('night', night);
  }

  /** A fixed dome of small stars for the night climb. Follows the camera so it never gets closer. */
  private static starField(): THREE.Points {
    const n = 420;
    const pos = new Float32Array(n * 3);
    let seed = 11;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const up = 0.08 + r() * 0.92;
      const flat = Math.sqrt(1 - up * up);
      pos.set([Math.cos(a) * flat * 180, up * 180, Math.sin(a) * flat * 180], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const stars = new THREE.Points(geo, new THREE.PointsMaterial({ color: '#fff3dc', size: 2, sizeAttenuation: false, fog: false }));
    stars.frustumCulled = false;
    stars.onBeforeRender = (_r, _s, camera) => stars.position.copy(camera.position);
    return stars;
  }

  private shiftX = 0;
  private shiftY = 0;

  /**
   * Centre the 3D view in the part of the screen a panel leaves free.
   * `free` is that area's centre in screen pixels, or null for the whole screen.
   */
  frameFree(free: { x: number; y: number } | null, dt: number): void {
    const tx = free ? innerWidth / 2 - free.x : 0;
    const ty = free ? innerHeight / 2 - free.y : 0;
    const k = Math.min(1, dt * 8);
    this.shiftX += (tx - this.shiftX) * k;
    this.shiftY += (ty - this.shiftY) * k;
    if (Math.abs(this.shiftX) < 0.5 && Math.abs(this.shiftY) < 0.5) this.camera.clearViewOffset();
    else this.camera.setViewOffset(innerWidth, innerHeight, this.shiftX, this.shiftY, innerWidth, innerHeight);
  }

  private baseFov = 56;
  private kicked = 0;

  resize(): void {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.baseFov = w < h ? 66 : 56;
    this.camera.fov = this.baseFov + this.kicked;
    this.camera.updateProjectionMatrix();
  }

  /** Widen the view by a few degrees for a burst of speed (dive, bounce). */
  kick(degrees: number): void {
    if (Math.abs(degrees - this.kicked) < 0.01) return;
    this.kicked = degrees;
    this.camera.fov = this.baseFov + degrees;
    this.camera.updateProjectionMatrix();
  }

  /** Called every frame with its length; adjusts the pixel ratio in small steps. */
  render(dt: number): void {
    if (dt > 1 / 45) this.slow += dt;
    else this.slow = Math.max(0, this.slow - dt * 0.5);
    if (dt < 1 / 58) this.fast += dt;
    else this.fast = 0;
    const max = Math.min(devicePixelRatio, 2);
    if (this.slow > 1.5 && this.ratio > Math.max(0.75, max * 0.5)) {
      this.ratio = Math.max(0.75, this.ratio - 0.25);
      this.renderer.setPixelRatio(this.ratio);
      this.slow = 0;
    } else if (this.fast > 6 && this.ratio < max) {
      this.ratio = Math.min(max, this.ratio + 0.25);
      this.renderer.setPixelRatio(this.ratio);
      this.fast = 0;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Screen position of a world point, or null when it is behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    if (v.z > 1) return null;
    return { x: ((v.x + 1) / 2) * innerWidth, y: ((1 - v.y) / 2) * innerHeight };
  }
}
