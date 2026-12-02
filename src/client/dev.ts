import type { Tuning } from '../shared/sim/tuning';
import { view } from './run';

const RANGES: Record<string, [number, number, number]> = {
  runSpeed: [4, 11, 0.1],
  groundAccel: [20, 140, 1],
  airAccel: [5, 80, 1],
  groundStop: [10, 120, 1],
  gravity: [15, 60, 0.5],
  jumpSpeed: [6, 18, 0.1],
  jumpCut: [0.2, 1, 0.01],
  coyoteTicks: [0, 15, 1],
  bufferTicks: [0, 15, 1],
  diveSpeed: [5, 16, 0.1],
  diveHop: [0, 10, 0.1],
  slideTicks: [0, 40, 1],
  knockSpeed: [3, 18, 0.1],
  knockUp: [0, 14, 0.1],
  stunTicks: [0, 80, 1],
};

/**
 * Sliders for the feel prototype (?dev in the URL). Values print as one line
 * to paste back into tuning.ts once they feel right.
 */
export function mountDevPanel(root: HTMLElement, tuning: Tuning): (now: number, calls: number) => void {
  root.hidden = false;
  const stats = document.createElement('p');
  root.append(stats);
  const add = (name: string, get: () => number, set: (v: number) => void, [lo, hi, stepBy]: [number, number, number]) => {
    const label = document.createElement('label');
    const value = document.createElement('span');
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(lo);
    input.max = String(hi);
    input.step = String(stepBy);
    input.value = String(get());
    value.textContent = String(get());
    input.addEventListener('input', () => {
      set(Number(input.value));
      value.textContent = input.value;
    });
    label.append(name, value, input);
    root.append(label);
  };
  for (const [key, range] of Object.entries(RANGES)) {
    const k = key as keyof Tuning;
    add(key, () => tuning[k], (v) => (tuning[k] = v), range);
  }
  add('camDistance', () => view.distance, (v) => (view.distance = v), [4, 14, 0.1]);
  add('camHeight', () => view.height, (v) => (view.height = v), [1, 9, 0.1]);
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = 'Copy values';
  copy.addEventListener('click', () => {
    void navigator.clipboard?.writeText(JSON.stringify({ ...tuning, ...view }));
  });
  root.append(copy);

  let frames = 0;
  let since = performance.now();
  return (now, calls) => {
    frames++;
    if (now - since >= 500) {
      stats.textContent = `${Math.round((frames * 1000) / (now - since))} fps · ${calls} draws`;
      frames = 0;
      since = now;
    }
  };
}
