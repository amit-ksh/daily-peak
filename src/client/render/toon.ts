import * as THREE from 'three';

let ramp: THREE.DataTexture | null = null;

/** Three hard light bands: shadow, mid, lit. */
function gradient(): THREE.DataTexture {
  if (ramp) return ramp;
  const data = new Uint8Array([120, 120, 120, 255, 200, 200, 200, 255, 255, 255, 255, 255]);
  ramp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  ramp.minFilter = THREE.NearestFilter;
  ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  return ramp;
}

export const toon = (color: THREE.ColorRepresentation, map?: THREE.Texture): THREE.MeshToonMaterial =>
  new THREE.MeshToonMaterial({ color, gradientMap: gradient(), ...(map ? { map } : {}) });

function canvasTexture(draw: (g: CanvasRenderingContext2D, size: number) => void, repeatX: number, repeatY = 1): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

/** Diagonal stripes, so moving and dangerous parts never rely on colour alone. */
export const stripes = (a: string, b: string, repeat: number): THREE.CanvasTexture =>
  canvasTexture((g, size) => {
    g.fillStyle = a;
    g.fillRect(0, 0, size, size);
    g.fillStyle = b;
    for (let i = -size; i < size * 2; i += 32) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 16, 0);
      g.lineTo(i + 16 - size, size);
      g.lineTo(i - size, size);
      g.closePath();
      g.fill();
    }
  }, repeat);

/** Chevrons pointing along +v, scrolled to show which way a belt runs. */
export const chevrons = (a: string, b: string): THREE.CanvasTexture =>
  canvasTexture((g, size) => {
    g.fillStyle = a;
    g.fillRect(0, 0, size, size);
    g.strokeStyle = b;
    g.lineWidth = 9;
    g.lineCap = 'square';
    g.beginPath();
    g.moveTo(12, 42);
    g.lineTo(32, 22);
    g.lineTo(52, 42);
    g.stroke();
  }, 2, 3);

/** Small dots, for tiles that will drop. */
export const dots = (a: string, b: string): THREE.CanvasTexture =>
  canvasTexture((g, size) => {
    g.fillStyle = a;
    g.fillRect(0, 0, size, size);
    g.fillStyle = b;
    for (const [x, y] of <[number, number][]>[
      [16, 16],
      [48, 16],
      [32, 32],
      [16, 48],
      [48, 48],
    ]) {
      g.beginPath();
      g.arc(x, y, 4.5, 0, Math.PI * 2);
      g.fill();
    }
  }, 1);

/** Big soft floor tiles, two creams. Mapped in world metres so speed and scale read on every platform. */
export function floorTiles(a: string, b: string): THREE.CanvasTexture {
  const tex = canvasTexture((g, size) => {
    g.fillStyle = a;
    g.fillRect(0, 0, size, size);
    g.fillStyle = b;
    g.fillRect(0, 0, size / 2, size / 2);
    g.fillRect(size / 2, size / 2, size / 2, size / 2);
  }, 1);
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/**
 * Replace a geometry's UVs with box mapping in world units, `metres` per texture repeat.
 * Call after the geometry is moved into place.
 */
export function worldUV(geo: THREE.BufferGeometry, metres: number): void {
  const pos = geo.getAttribute('position');
  const normal = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const x = pos.getX(i) / metres;
    const y = pos.getY(i) / metres;
    const z = pos.getZ(i) / metres;
    if (ny >= nx && ny >= Math.abs(normal.getZ(i))) uv.setXY(i, x, z);
    else if (nx >= Math.abs(normal.getZ(i))) uv.setXY(i, z, y);
    else uv.setXY(i, x, y);
  }
  uv.needsUpdate = true;
}

/** Planks, for the trick doors. Every door looks the same. */
export const planks = (a: string, b: string): THREE.CanvasTexture =>
  canvasTexture((g, size) => {
    g.fillStyle = a;
    g.fillRect(0, 0, size, size);
    g.fillStyle = b;
    for (let x = 0; x < size; x += 16) g.fillRect(x, 0, 3, size);
    g.fillRect(0, 28, size, 6);
  }, 1);

export const PALETTE = {
  ink: '#2a2238',
  sky: '#a9dcf0',
  night: '#1f2747',
  floor: '#f6e9cc',
  floorTile: '#eedcb6',
  floorSide: '#d2b07f',
  slip: '#cfeefa',
  mover: '#f3b63f',
  danger: '#ef5b5b',
  cream: '#fff3dc',
  bounce: '#8c6cf0',
  summit: '#ffd34d',
  pole: '#5b4d74',
  wall: '#c9b48c',
  belt: '#6f8fa8',
  tile: '#f7cf8a',
  door: '#b9824f',
  leaf: '#5cbf5a',
  cloud: '#ffffff',
  rock: '#a48d72',
} as const;
