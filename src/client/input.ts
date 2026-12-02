// Touch joystick, touch buttons, keyboard and camera drag. Produces a stick
// vector in screen terms; game.ts turns it into a world direction.

export interface Controls {
  /** Stick, x right and y forward, length up to 1. */
  x: number;
  y: number;
  jump: boolean;
  dive: boolean;
  /** Camera drag since the last read, in pixels. */
  look: number;
  /** Any input at all this frame, for the countdown skip and the tutorial. */
  active: boolean;
}

const STICK_RADIUS = 56;
const DEAD = 0.14;

export function createControls(): () => Controls {
  const keys = new Set<string>();
  let stickId: number | null = null;
  let lookId: number | null = null;
  let ox = 0;
  let oy = 0;
  let sx = 0;
  let sy = 0;
  let lookX = 0;
  let look = 0;
  let jumpTouch = false;
  let diveTouch = false;

  const touch = document.getElementById('touch')!;
  const stick = document.getElementById('stick')!;
  const knob = document.getElementById('knob')!;
  const jump = document.getElementById('jump')!;
  const dive = document.getElementById('dive')!;

  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());

  touch.addEventListener('pointerdown', (e) => {
    touch.setPointerCapture(e.pointerId);
    if (e.clientX < innerWidth * 0.5 && stickId === null && e.pointerType !== 'mouse') {
      stickId = e.pointerId;
      ox = e.clientX;
      oy = e.clientY;
      sx = sy = 0;
      stick.hidden = false;
      stick.style.left = `${ox}px`;
      stick.style.top = `${oy}px`;
      knob.style.transform = '';
    } else if (lookId === null) {
      lookId = e.pointerId;
      lookX = e.clientX;
    }
  });
  touch.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) {
      let dx = e.clientX - ox;
      let dy = e.clientY - oy;
      const d = Math.hypot(dx, dy);
      if (d > STICK_RADIUS) {
        dx = (dx / d) * STICK_RADIUS;
        dy = (dy / d) * STICK_RADIUS;
      }
      sx = dx / STICK_RADIUS;
      sy = -dy / STICK_RADIUS;
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
    } else if (e.pointerId === lookId) {
      look += e.clientX - lookX;
      lookX = e.clientX;
    }
  });
  const release = (e: PointerEvent) => {
    if (e.pointerId === stickId) {
      stickId = null;
      sx = sy = 0;
      stick.hidden = true;
    }
    if (e.pointerId === lookId) lookId = null;
  };
  touch.addEventListener('pointerup', release);
  touch.addEventListener('pointercancel', release);

  const hold = (el: HTMLElement, set: (on: boolean) => void) => {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('down');
      set(true);
    });
    const up = () => {
      el.classList.remove('down');
      set(false);
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
  };
  hold(jump, (on) => (jumpTouch = on));
  hold(dive, (on) => (diveTouch = on));

  return () => {
    let x = sx;
    let y = sy;
    const kx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const ky = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    if (kx || ky) {
      const d = Math.hypot(kx, ky);
      x = kx / d;
      y = ky / d;
    }
    const len = Math.hypot(x, y);
    if (len < DEAD) x = y = 0;
    const jumpOn = jumpTouch || keys.has('Space');
    const diveOn = diveTouch || keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('KeyE');
    const out: Controls = {
      x,
      y,
      jump: jumpOn,
      dive: diveOn,
      look,
      active: len >= DEAD || jumpOn || diveOn,
    };
    look = 0;
    return out;
  };
}
