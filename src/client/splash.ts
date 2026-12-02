import { context, requestExpandedMode } from '@devvit/web/client';
import type { DayState, PastDay } from '../shared/api';
import { buildCourse, MODS } from '../shared/course/generate';
import { PIECES } from '../shared/course/pieces';
import { call, failed } from './net';

// The feed card: plain DOM and one SVG, no 3D engine, so it opens instantly.
// The SVG is drawn at the card's real pixel size, so it fills any card shape and stays crisp.

const play = document.getElementById('play')!;
play.addEventListener('click', (event) => requestExpandedMode(event, 'game'));

const set = (id: string, text: string) => {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
};

const INK = '#2a2238';
const SAND = '#f4e6c8';
const SAND_LIT = '#fff6e0';
const SAND_SIDE = '#e3cfa4';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The Wob as on the course: mint egg, sprout, shiny eyes, blush. `ghost` is see-through. */
function wob(x: number, y: number, r: number, ghost = false, cls = ''): string {
  const op = ghost ? ' opacity="0.45"' : '';
  return (
    `<g class="${cls}" transform="translate(${x} ${y})"${op}>` +
    `<ellipse cx="0" cy="${r * 1.02}" rx="${r * 0.8}" ry="${r * 0.22}" fill="${INK}" opacity="0.18"/>` +
    `<path d="M0 ${-r * 1.05}c-1 ${-r * 0.35} -1 ${-r * 0.45} 0 ${-r * 0.6}" stroke="#3d8f3b" stroke-width="${r * 0.14}" fill="none" stroke-linecap="round"/>` +
    `<path d="M0 ${-r * 1.5}q${-r * 0.55} ${-r * 0.32} ${-r * 0.75} ${r * 0.05}q${r * 0.42} ${r * 0.2} ${r * 0.75} ${-r * 0.05}z" fill="#5cbf5a" stroke="#3d8f3b" stroke-width="${r * 0.08}"/>` +
    `<path d="M0 ${-r * 1.5}q${r * 0.55} ${-r * 0.32} ${r * 0.75} ${r * 0.05}q${-r * 0.42} ${r * 0.2} ${-r * 0.75} ${-r * 0.05}z" fill="#5cbf5a" stroke="#3d8f3b" stroke-width="${r * 0.08}"/>` +
    `<ellipse rx="${r * 0.86}" ry="${r}" fill="#4fc3a1" stroke="${INK}" stroke-width="${Math.max(1.6, r * 0.16)}"/>` +
    `<ellipse cx="${-r * 0.32}" cy="${-r * 0.42}" rx="${r * 0.28}" ry="${r * 0.16}" fill="#fff" opacity="0.28" transform="rotate(-25 ${-r * 0.32} ${-r * 0.42})"/>` +
    `<ellipse cx="${-r * 0.3}" cy="${-r * 0.1}" rx="${r * 0.13}" ry="${r * 0.19}" fill="#1c1626"/><ellipse cx="${r * 0.3}" cy="${-r * 0.1}" rx="${r * 0.13}" ry="${r * 0.19}" fill="#1c1626"/>` +
    `<circle cx="${-r * 0.26}" cy="${-r * 0.17}" r="${r * 0.05}" fill="#fff"/><circle cx="${r * 0.34}" cy="${-r * 0.17}" r="${r * 0.05}" fill="#fff"/>` +
    `<ellipse cx="${-r * 0.55}" cy="${r * 0.18}" rx="${r * 0.15}" ry="${r * 0.09}" fill="#f29bb0" opacity="0.8"/><ellipse cx="${r * 0.55}" cy="${r * 0.18}" rx="${r * 0.15}" ry="${r * 0.09}" fill="#f29bb0" opacity="0.8"/>` +
    `<path d="M${-r * 0.13} ${r * 0.2}q${r * 0.13} ${r * 0.13} ${r * 0.26} 0" stroke="#1c1626" stroke-width="${r * 0.08}" fill="none" stroke-linecap="round"/>` +
    '</g>'
  );
}

/** A small obstacle icon standing on a step top at (x, y), for a step `w` wide. */
function obstacle(piece: string, x: number, y: number, w: number, s: number): string {
  const line = `stroke="${INK}" stroke-width="${Math.max(1.4, s * 0.16)}" stroke-linejoin="round" stroke-linecap="round"`;
  const post = (px: number, h: number) => `<path d="M${px} ${y}V${y - h}" ${line}/>`;
  switch (piece) {
    case 'sweeper':
    case 'doubleSweeper': {
      // A spinning bar on a short post.
      const bars = piece === 'sweeper' ? [s * 0.9] : [s * 0.7, s * 1.5];
      return post(x, s * 1.6) + bars.map((h, i) => `<rect x="${x - w * 0.32}" y="${y - h - s * 0.22}" width="${w * 0.64}" height="${s * 0.44}" rx="${s * 0.22}" fill="${i ? '#f2c230' : '#ef5b5b'}" ${line}/>`).join('');
    }
    case 'hammers': {
      // An A-frame with a hanging block.
      const h = s * 2.6;
      return `<path d="M${x - w * 0.3} ${y}L${x - w * 0.22} ${y - h}H${x + w * 0.22}L${x + w * 0.3} ${y}" fill="none" stroke="#5b4d74" stroke-width="${s * 0.3}" stroke-linejoin="round"/>` +
        `<path d="M${x} ${y - h}L${x + s * 0.5} ${y - h * 0.45}" ${line}/>` +
        `<rect x="${x + s * 0.05}" y="${y - h * 0.48}" width="${s * 0.95}" height="${s * 0.8}" rx="${s * 0.12}" fill="#e8806f" ${line} transform="rotate(-18 ${x + s * 0.5} ${y - h * 0.1})"/>`;
    }
    case 'pushers':
      return `<rect x="${x - w * 0.36}" y="${y - s * 0.95}" width="${s * 1.2}" height="${s * 0.95}" rx="${s * 0.12}" fill="#ef8d5b" ${line}/>` +
        `<path d="M${x - w * 0.36 + s * 1.4} ${y - s * 0.48}h${s * 0.8}m${-s * 0.3} ${-s * 0.3}l${s * 0.3} ${s * 0.3}l${-s * 0.3} ${s * 0.3}" fill="none" ${line}/>`;
    case 'bounce':
      return `<ellipse cx="${x}" cy="${y - s * 0.2}" rx="${w * 0.3}" ry="${s * 0.32}" fill="#8c6cf0" ${line}/>`;
    case 'tiles':
      return [-1, 0, 1].map((k) => `<rect x="${x + k * s * 1.05 - s * 0.45}" y="${y - s * 0.42}" width="${s * 0.9}" height="${s * 0.42}" rx="${s * 0.08}" fill="#f2c230" ${line}/>`).join('');
    case 'conveyor':
      return [-1, 0, 1].map((k) => `<path d="M${x + k * s * 0.9 + s * 0.25} ${y - s * 0.75}l${-s * 0.4} ${s * 0.3}l${s * 0.4} ${s * 0.3}" fill="none" ${line}/>`).join('');
    case 'lift':
      return `<rect x="${x - w * 0.24}" y="${y - s * 1.7}" width="${w * 0.48}" height="${s * 0.36}" rx="${s * 0.1}" fill="#d9c49b" ${line}/>` +
        `<path d="M${x} ${y - s * 0.3}v${-s * 0.9}m${-s * 0.3} ${s * 0.3}l${s * 0.3} ${-s * 0.3}l${s * 0.3} ${s * 0.3}" fill="none" ${line}/>`;
    case 'fanBridge':
      return [0, 1, 2].map((k) => `<path d="M${x - w * 0.3} ${y - s * (0.6 + k * 0.45)}q${w * 0.15} ${-s * 0.25} ${w * 0.3} 0t${w * 0.3} 0" fill="none" stroke="#ffffff" stroke-width="${s * 0.22}" stroke-linecap="round" opacity="0.9"/>`).join('');
    case 'doors':
      return [-1, 0, 1].map((k) => `<rect x="${x + k * s * 1.0 - s * 0.36}" y="${y - s * 1.3}" width="${s * 0.72}" height="${s * 1.3}" rx="${s * 0.1}" fill="${k === 0 ? '#c9b3e6' : '#fff8ea'}" ${line}/>`).join('');
    case 'hops':
      return [-1, 0, 1].map((k) => `<rect x="${x + k * s * 1.1 - s * 0.4}" y="${y - s * (0.7 + (k + 1) * 0.35)}" width="${s * 0.8}" height="${s * 0.3}" rx="${s * 0.12}" fill="${SAND_LIT}" ${line}/>`).join('');
    default:
      return '';
  }
}

/** A toon cloud: white bumps on a flat base with a soft blue underside. */
function cloud(x: number, y: number, s: number, cls: string): string {
  return (
    `<g class="${cls}" transform="translate(${x} ${y}) scale(${s})">` +
    '<path d="M-46 8a16 16 0 0 1 14-22a22 22 0 0 1 40-6a18 18 0 0 1 32 10a12 12 0 0 1 6 18z" fill="#ffffff"/>' +
    '<path d="M-46 8h92a12 12 0 0 1-4 4h-84a10 10 0 0 1-4-4z" fill="#d7ecf6"/>' +
    '</g>'
  );
}

/** Today's course as a side view at the card's real size: each piece a step up, the summit gate on top. */
function drawClimb(state: DayState): void {
  const svg = document.getElementById('climb') as unknown as SVGSVGElement;
  // The drawing fills the whole card; the course fits between the header and the bottom card,
  // which rests on the cloud sea.
  const W = Math.max(240, Math.round(innerWidth));
  const H = Math.max(160, Math.round(innerHeight));
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const headBottom = document.querySelector('.top')!.getBoundingClientRect().bottom;
  const cardTop = document.querySelector('.card')!.getBoundingClientRect().top;
  const room = Math.max(70, cardTop - headBottom);
  const { world } = buildCourse(state.spec);
  const segs = world.segments;
  const top = Math.max(...segs.map((s) => s.c.y + Math.max(0, s.h.y - 3)));
  // Unit size for icons and the Wob, from the card's height.
  const u = Math.max(4.5, Math.min(11, room / 15, W / 60));
  const left = u * 2.2;
  const right = W - u * 4.5;
  const base = cardTop + u * 0.6;
  const peakY = headBottom + u * 7.2;
  const y = (v: number) => base - u * 1.6 - (v / Math.max(1, top)) * (base - u * 1.6 - peakY);
  const step = (right - left) / segs.length;
  // Where the summit gate starts, so labels keep clear of it.
  const gateLeft = left + segs.length * step - step * 0.5 - Math.max(u * 2.2, step * 0.5) - u * 0.5;
  const finaleIndex = segs.findIndex((s, i) => s.piece === state.spec.finale && i > segs.length - 4);

  // Sky: sun behind the summit, far hills, drifting clouds.
  let out =
    `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c6ebf7"/><stop offset="1" stop-color="#a9dcf0"/></linearGradient>` +
    `<radialGradient id="sun"><stop offset="0" stop-color="#fff4c2"/><stop offset="0.55" stop-color="#ffe9a0" stop-opacity="0.75"/><stop offset="1" stop-color="#ffe9a0" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${W}" height="${H}" fill="url(#sky)"/>` +
    `<circle cx="${right - u * 1.5}" cy="${peakY - u * 1.5}" r="${u * 9}" fill="url(#sun)"/>` +
    `<path d="M0 ${base - u * 4}q${W * 0.12} ${-u * 4} ${W * 0.25} ${-u * 1.5}t${W * 0.25} ${-u}t${W * 0.25} ${u * 0.6}t${W * 0.25} ${-u * 2}V${H}H0z" fill="#93cde6"/>` +
    `<path d="M0 ${base - u * 1.6}q${W * 0.15} ${-u * 3} ${W * 0.3} ${-u}t${W * 0.35} ${u * 0.4}t${W * 0.35} ${-u * 1.6}V${H}H0z" fill="#86c4df"/>` +
    cloud(W * 0.16, peakY + u * 0.5, u / 11, 'drift a') +
    cloud(W * 0.48, u * 3.2, u / 14, 'drift b') +
    cloud(W * 0.82, Math.max(peakY + u * 3, base - u * 6.5), u / 13, 'drift c');

  // The course: a filled step profile, lit tops, shaded rises.
  let d = `M ${left} ${H + 4} L ${left} ${y(0)}`;
  const tops: string[] = [];
  const rises: string[] = [];
  const icons: string[] = [];
  segs.forEach((s, i) => {
    const rise = Math.max(0, s.h.y - 3);
    const y0 = y(s.c.y - rise);
    const y1 = y(s.c.y + rise);
    const x0 = left + i * step;
    const x1 = x0 + step;
    const xr = x1 - step * 0.3;
    d += ` L ${x0} ${y0} L ${xr} ${y0} L ${x1} ${y1}`;
    tops.push(`M ${x0 + 2} ${y0 + 2.5} L ${xr - 1} ${y0 + 2.5}`);
    if (y1 < y0 - 1) rises.push(`M ${xr} ${y0} L ${x1} ${y1} L ${x1} ${H + 4} L ${xr} ${H + 4} Z`);
    icons.push(obstacle(s.piece, x0 + step * 0.36, y0, step * 0.7, Math.min(u * 0.95, step * 0.2)));
    if (i === finaleIndex) {
      // The community's finale: a pink flag, and the vote count when there was a vote.
      const fx = x0 + step * 0.66;
      const tag = state.finaleVotes ? `Finale · ${state.finaleVotes} vote${state.finaleVotes === 1 ? '' : 's'}` : 'Finale';
      const tw = tag.length * u * 0.62 + u * 1.2;
      icons.push(
        `<g class="flag"><path d="M${fx} ${y0}V${y0 - u * 3}" stroke="${INK}" stroke-width="${u * 0.2}" stroke-linecap="round"/>` +
          `<path class="cloth" d="M${fx} ${y0 - u * 3}h${u * 1.7}l${-u * 0.45} ${u * 0.6}l${u * 0.45} ${u * 0.6}H${fx}z" fill="#e8578c" stroke="${INK}" stroke-width="${u * 0.16}" stroke-linejoin="round"/></g>` +
          `<g transform="translate(${Math.max(u, Math.min(fx - tw / 2, gateLeft - tw - u * 0.6))} ${y0 - u * 5.4})"><rect width="${tw}" height="${u * 1.7}" rx="${u * 0.85}" fill="#fff8ea" stroke="${INK}" stroke-width="${u * 0.16}"/>` +
          `<text x="${tw / 2}" y="${u * 1.18}" text-anchor="middle" font-size="${u * 1.02}" fill="${INK}">${esc(tag)}</text></g>`
      );
    }
  });
  const end = left + segs.length * step;
  const summitY = y(top);
  d += ` L ${end} ${summitY} L ${end} ${H + 4} Z`;
  out +=
    `<path d="${d}" fill="${SAND}"/>` +
    `<path d="${rises.join(' ')}" fill="${SAND_SIDE}"/>` +
    `<path d="${tops.join(' ')}" stroke="${SAND_LIT}" stroke-width="${u * 0.45}" stroke-linecap="round" fill="none"/>` +
    `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${Math.max(2.5, u * 0.38)}" stroke-linejoin="round"/>` +
    icons.join('');

  // The summit gate: two posts and our gold chevron, never Reddit's arrow.
  const gx = end - step * 0.5;
  const gw = Math.max(u * 2.2, step * 0.5);
  const gh = u * 3.6;
  out +=
    `<g><rect x="${gx - gw}" y="${summitY - gh}" width="${u * 0.55}" height="${gh}" rx="${u * 0.15}" fill="#5b4d74" stroke="${INK}" stroke-width="${u * 0.12}"/>` +
    `<rect x="${gx + gw - u * 0.55}" y="${summitY - gh}" width="${u * 0.55}" height="${gh}" rx="${u * 0.15}" fill="#5b4d74" stroke="${INK}" stroke-width="${u * 0.12}"/>` +
    `<path d="M${gx - gw - u * 0.5} ${summitY - gh} L${gx} ${summitY - gh - u * 2} L${gx + gw + u * 0.5} ${summitY - gh} L${gx + gw - u * 0.5} ${summitY - gh} L${gx} ${summitY - gh - u * 1.05} L${gx - gw + u * 0.5} ${summitY - gh} Z" fill="#ffd34d" stroke="${INK}" stroke-width="${u * 0.22}" stroke-linejoin="round"/></g>`;

  // Today's real summits stand at the top as see-through Wobs, one per climber, up to five.
  const up = Math.min(5, state.finishers);
  for (let k = 0; k < up; k++) out += wob(gx + (k - (up - 1) / 2) * u * 1.15, summitY - u * 0.95, u * 0.72, true);

  // Our Wob waits at the start, bobbing gently.
  out += wob(left + step * 0.42, y(0) - u * 1.9, u * 1.65, false, 'bob');

  // A cloud sea along the bottom, as below the course in the game.
  let sea = `M 0 ${H} L 0 ${base - u * 0.4}`;
  for (let x = 0; x < W + u * 4; x += u * 3.4) sea += ` q ${u * 1.7} ${-u * 1.9} ${u * 3.4} 0`;
  out += `<path d="${sea} L ${W} ${H} Z" fill="#ffffff"/><path d="M0 ${H - u * 0.35}H${W}" stroke="#d7ecf6" stroke-width="${u * 0.7}"/>`;

  svg.innerHTML = out;
}

async function start(): Promise<void> {
  const state = await call<DayState>('state');
  if (failed(state)) return;
  const postDay = (context.postData as { utcDay?: number } | undefined)?.utcDay ?? (new URLSearchParams(location.search).has('day') ? Number(new URLSearchParams(location.search).get('day')) : undefined);
  if (typeof postDay === 'number' && postDay < state.utcDay) {
    const r = await call<{ past: PastDay | null }>(`past?day=${postDay}`);
    if (!failed(r) && r.past) return pastCard(state, r.past);
  }
  const mod = MODS[state.spec.mod];
  set('day', `Day ${state.number}`);
  const picked = state.finaleVotes ? `, picked by ${state.finaleVotes} vote${state.finaleVotes === 1 ? '' : 's'}` : '';
  set('twist', `${mod.name}. Finale: ${PIECES[state.spec.finale].name}${picked}.`);
  const p = state.player;
  if (p.best !== null) {
    set('me', `Your best ${(p.best / 60).toFixed(2)} s, #${p.rank} of ${state.finishers}.${p.streak ? ` ${p.streak} day streak.` : ''}`);
    set('play', 'Climb again');
  } else if (p.atRisk) {
    set('me', `Climb today to keep your ${p.streak} day streak.`);
  } else if (state.crowned) {
    set('me', `Yesterday's top climber: ${state.crowned}.`);
  }
  // The shared climb is always on the card, so a quiet day still reads as the subreddit's.
  const { metres, climbs } = state.community;
  set(
    'crowd-text',
    metres > 0
      ? `The subreddit has climbed ${metres.toLocaleString('en-US')} m today, ${climbs} climb${climbs === 1 ? '' : 's'}.`
      : "Nobody has summited yet today. Start the subreddit's climb."
  );
  drawClimb(state);
  // Redraw at the new size when the card changes shape (rotation, wider feed).
  let pending = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => drawClimb(state));
  }).observe(document.body);
}

/** An earlier day's post: that day's course and result, with today one tap away. */
function pastCard(state: DayState, past: PastDay): void {
  const mod = MODS[past.spec.mod];
  set('day', `Day ${past.number} · closed`);
  set('twist', `${mod.name}. Finale: ${PIECES[past.spec.finale].name}.`);
  const top = past.podium[0];
  set('me', top ? `Top climber: ${top.name}, ${(top.value / 60).toFixed(2)} s.` : `Day ${past.number} has closed.`);
  set('play', 'Open');
  set('crowd-text', `${past.finishers} climber${past.finishers === 1 ? '' : 's'} reached the summit. Today's climb is day ${state.number}.`);
  const view = { ...state, spec: past.spec, finaleVotes: past.finaleVotes, finishers: past.finishers };
  drawClimb(view);
  let pending = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => drawClimb(view));
  }).observe(document.body);
}

start().catch((error: unknown) => console.error('Splash failed', error));
