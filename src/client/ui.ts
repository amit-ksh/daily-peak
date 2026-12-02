import type { Card } from '../shared/api';
import { colorHex } from '../shared/looks';
import { TICK_RATE } from '../shared/sim/tuning';
import { play } from './sound';

export const $ = (id: string): HTMLElement => document.getElementById(id)!;

type Child = Node | string | null | undefined | false;

/** Tiny element builder: h('p.note', 'text'), h('button.go', { onclick }, 'Climb'). */
export function h(tag: string, ...rest: (Child | Record<string, unknown>)[]): HTMLElement {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const part of rest) {
    if (part === null || part === undefined || part === false) continue;
    if (typeof part === 'string' || part instanceof Node) el.append(part);
    else {
      for (const [k, v] of Object.entries(part)) {
        if (k.startsWith('on') && typeof v === 'function') {
          el.addEventListener(k.slice(2), (e) => {
            if (k === 'onclick') play('tap');
            (v as (e: Event) => void)(e);
          });
        } else if (v === true) el.setAttribute(k, '');
        else if (v !== false && v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
  }
  return el;
}

export const seconds = (ticks: number): string => (ticks / TICK_RATE).toFixed(2);

export function clockText(ticks: number): string {
  const s = ticks / TICK_RATE;
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(2).padStart(5, '0')}`;
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A small hand-drawn flame for streaks. Never an emoji. */
export function flame(lit = true): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 24');
  svg.setAttribute('class', `flame${lit ? '' : ' out'}`);
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<path d="M10 1C11 6 17 8 17 15a7 7 0 0 1-14 0c0-4 2-6 4-8 0 3 1 4 2 4 0-4 0-7 1-10z" fill="currentColor" stroke="#2a2238" stroke-width="2" stroke-linejoin="round"/>' +
    '<path d="M10 13c1 2 3 3 3 5a3 3 0 0 1-6 0c0-2 2-3 3-5z" fill="#fff3dc"/>';
  return svg;
}

/** A small padlock beside locked wardrobe items. */
export function lock(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 18');
  svg.setAttribute('class', 'lock');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<path d="M4.5 8V5.5a3.5 3.5 0 0 1 7 0V8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
    '<rect x="2" y="8" width="12" height="9" rx="2.5" fill="currentColor"/>';
  return svg;
}

/** A small crown for the day's top climber. */
export function crown(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 20');
  svg.setAttribute('class', 'crown');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<path d="M2 6l5 4 5-8 5 8 5-4-2 12H4z" fill="#ffd34d" stroke="#2a2238" stroke-width="2" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="13" r="1.8" fill="#e8578c"/>';
  return svg;
}

/** A medal disc in its metal colour, with the word beside it for colour-blind players. */
export function medalBadge(medal: 'gold' | 'silver' | 'bronze'): HTMLElement {
  const word = medal[0]!.toUpperCase() + medal.slice(1);
  return h(`span.medal.${medal}`, h('i', { 'aria-hidden': 'true' }), word);
}

/** Wob face icon, drawn in the player's colour. Stands in for a missing Reddit avatar. */
function wobIcon(color: string): string {
  return (
    `<svg viewBox="0 0 40 40" aria-hidden="true"><ellipse cx="20" cy="22" rx="15" ry="16" fill="${color}" stroke="#2a2238" stroke-width="2.5"/>` +
    '<ellipse cx="15" cy="20" rx="2.3" ry="3.2" fill="#1c1626"/><ellipse cx="25" cy="20" rx="2.3" ry="3.2" fill="#1c1626"/>' +
    '<path d="M17 27q3 2.5 6 0" stroke="#1c1626" stroke-width="1.8" fill="none" stroke-linecap="round"/>' +
    '<path d="M20 6v-3M20 4q-5-3-7 0q4 2 7 0q5-3 7 0q-4 2-7 0" stroke="#3d8f3b" stroke-width="1.6" fill="#5cbf5a"/></svg>'
  );
}

/** Reddit avatar if it loads, otherwise the player's Wob. */
export function avatar(card: Card): HTMLElement {
  const box = h('span.avatar');
  const fallback = () => {
    box.innerHTML = wobIcon(colorHex(card.look.color));
  };
  if (card.snoo) {
    const img = h('img', { src: card.snoo, alt: '', referrerpolicy: 'no-referrer', loading: 'lazy', decoding: 'async' }) as HTMLImageElement;
    img.addEventListener('error', fallback, { once: true });
    box.append(img);
  } else fallback();
  return box;
}

let noteTimer = 0;
/** A short status line at the top of the screen. */
export function note(text: string, ms = 2600): void {
  const el = $('note');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => (el.hidden = true), ms);
}

/** One bottom sheet at a time. */
export function openSheet(...content: Child[]): HTMLElement {
  const sheet = $('sheet');
  // Never two cards stacked: the home card steps aside while a sheet is open.
  $('home').hidden = true;
  sheet.replaceChildren(...content.filter((c): c is Node | string => Boolean(c)));
  sheet.hidden = false;
  sheet.scrollTop = 0;
  return sheet;
}

export function closeSheet(): void {
  $('sheet').hidden = true;
}

export const reducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
