import {
  connectRealtime,
  context,
  disconnectRealtime,
  getShareData,
  navigateTo,
  showLoginPrompt,
  showShareSheet,
} from '@devvit/web/client';
import type { DayMessage, DayState, FailOfDay, Ghost, LeaderboardResult, PastDay, RoomMessage, RoomState, Row, RunResult } from '../shared/api';
import { dayChannel, roomChannel } from '../shared/api';
import { buildCourse, MODS, planPieces, spotlightOf, type CourseSpec } from '../shared/course/generate';
import { PIECES, type PieceId } from '../shared/course/pieces';
import { COLORS, FACES, HATS, type Look } from '../shared/looks';
import { botStep } from '../shared/sim/bot';
import { checkpointTicks, decodeReplay } from '../shared/sim/replay';
import type { Body } from '../shared/sim/step';
import { T, TICK_RATE } from '../shared/sim/tuning';
import { mountDevPanel } from './dev';
import { createControls } from './input';
import { call, failed, remember } from './net';
import { Stage } from './render/stage';
import { Run } from './run';
import { isMuted, play, setMuted, unlockAudio } from './sound';
import { $, avatar, clockText, closeSheet, crown, flame, h, lock, medalBadge, note, openSheet, plural, reducedMotion, seconds } from './ui';

const params = new URLSearchParams(location.search);
const stage = new Stage($('view') as HTMLCanvasElement);
const readControls = createControls();
const labels = $('labels');

let day: DayState;
let serverOffset = 0;
let run: Run;
let courseKey = '';
let mode: 'home' | 'daily' | 'room' | 'watch' = 'home';
/** The recording being watched in watch mode. */
let watching: FailOfDay | null = null;
let room: RoomState | null = null;
let sharedGhost: Ghost | null = null;
/** This post's own day, when it is an earlier day's post. Its course stays climbable, unranked. */
let past: PastDay | null = null;
/** Showing the post's own (closed) day rather than today. */
let viewingPast = false;
const pastView = (): PastDay | null => (viewingPast ? past : null);
let lastBody: Body | null = null;
let lastReplay = '';
let tutorialTimer = 0;
/** Checkpoint ticks of the player's best run today, for split times. */
let bestSplits: number[] = [];
/** Courses whose flyover has been shown this session. */
const flown = new Set<string>();
let hudBase = '';
let bannerTimer = 0;
const PIECE_HINT: Record<PieceId, string> = {
  hops: 'Climbing pads, one sliding sideways.',
  sweeper: 'A low spinning bar. Jump it.',
  doubleSweeper: 'Two bars, one low and one high.',
  hammers: 'Swinging hammers on a narrow walk.',
  pushers: 'Blocks punching out of the walls.',
  tiles: 'Tiles drop a moment after you land.',
  conveyor: 'Belts running backwards.',
  bounce: 'A wall you bounce over.',
  lift: 'Ride the lifts up two floors.',
  fanBridge: 'A thin bridge in side gusts.',
  doors: 'Five doors. Two break open.',
};

const serverNow = () => Date.now() + serverOffset;
const dayLabel = () => `Day ${day.number}`;

// Sound may only start after a tap.
addEventListener('pointerdown', unlockAudio, { capture: true });
addEventListener('keydown', unlockAudio, { capture: true });

function useCourse(spec: CourseSpec): void {
  const key = JSON.stringify(spec);
  if (key === courseKey && run) return;
  run?.dispose();
  run = new Run(stage, buildCourse(spec).world, day.player.look, spec.mod === 'night', labels);
  courseKey = key;
  if (params.has('bot')) {
    // Dev only: the test bot climbs, so tools/e2e/film.mjs can capture a whole run.
    let state = { k: 0, wasRespawn: false };
    run.autopilot = (world, body) => {
      if (body.tick === 0) state = { k: 0, wasRespawn: false };
      return botStep(world, body, state);
    };
  }
}

// ---------- Heads-up display ----------

function showHud(on: boolean): void {
  $('hud').hidden = !on;
  $('pads').hidden = !on;
  document.body.classList.remove('summited', 'watching');
  // A fresh clock for every run; watch mode and the summit leave their own text here.
  $('clock').textContent = clockText(0);
  if (!on) {
    $('racers').hidden = true;
    $('tutorial').hidden = true;
    $('callout').textContent = '';
  }
}

function callout(text: string, small = false, ms = 700): void {
  const el = $('callout');
  el.textContent = text;
  el.classList.toggle('small', small);
  // Restart the pop animation, even for the same text twice in a row.
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
  if (ms > 0) {
    setTimeout(() => {
      if (el.textContent === text) el.textContent = '';
    }, ms);
  }
}

function showTutorial(): void {
  if (remember.get('tutorial') === '1') return;
  remember.set('tutorial', '1');
  const touch = matchMedia('(pointer: coarse)').matches;
  $('tutorial').replaceChildren(
    ...(touch
      ? [h('p', 'Drag anywhere on the left to move.'), h('p', 'Jump and Dive are on the right.')]
      : [h('p', 'WASD or arrow keys to move.'), h('p', 'Space to jump, Shift to dive, R to restart.')]),
    h('p.muted', 'Reach the summit gate at the top.')
  );
  $('tutorial').hidden = false;
  clearTimeout(tutorialTimer);
  tutorialTimer = window.setTimeout(() => ($('tutorial').hidden = true), 7000);
}

// ---------- Home ----------

function streakLine(): HTMLElement {
  const p = day.player;
  if (!p.signedIn) return h('p.stat-line', flame(false), 'Log in to keep a daily streak.');
  if (p.streak === 0) return h('p.stat-line', flame(false), 'Reach the summit today to start a streak.');
  if (p.atRisk) return h('p.stat-line', flame(true), `${plural(p.streak, 'day')} streak. Climb today to keep it.`);
  return h('p.stat-line', flame(true), `${plural(p.streak, 'day')} streak${p.freeze ? ', one freeze saved' : ''}.`);
}

function showHome(): void {
  mode = 'home';
  if (watching) {
    watching = null;
    run.setLook(day.player.look);
  }
  closeSheet();
  showHud(false);
  if (room) leaveRoom(false);
  const old = pastView();
  useCourse(old ? old.spec : day.spec);
  run.closeUp = false;
  run.reset(params.has('at') ? Number(params.get('at')) : -1);
  if (old) return showPastHome(old);
  const p = day.player;
  const mod = MODS[day.spec.mod];
  const finale = PIECES[day.spec.finale].name;
  const spotlight = spotlightOf(planPieces(day.spec));
  const best = p.best !== null
    ? h('p.stat-line', `Your best today: ${seconds(p.best)} s, #${p.rank} of ${day.finishers}.`)
    : h('p.stat-line.muted', day.finishers ? `${plural(day.finishers, 'climber')} reached the summit today.` : 'Nobody has reached the summit yet today.');
  const king = day.yesterday?.podium[0];
  const yesterday = king
    ? h('p.stat-line.crowned', h('span.crowned-face', avatar(king), crown()), `Crowned: ${king.name}, ${seconds(king.value)} s yesterday.`)
    : null;
  const fail = day.fail
    ? h(
        'p.stat-line.fail-line',
        h('span.fail-text', `Fail of the day: ${day.fail.name} ${failWords(day.fail)}.`),
        h('button.link', { type: 'button', onclick: () => watchFail(day.fail!) }, 'Watch')
      )
    : null;
  const community = h('p.stat-line.muted', { id: 'community' }, communityText());
  community.hidden = day.community.metres === 0;
  const home = $('home');
  home.replaceChildren(
    h('div.title-row', h('h1', 'Daily Peak'), h('span.kicker', dayLabel())),
    h(
      'div.twist',
      h('p', h('b', mod.name), ` · ${mod.detail}`),
      h('p', `Finale: ${finale}${day.finaleVotes ? `, picked by ${plural(day.finaleVotes, 'vote')}` : ''}.`),
      spotlight ? h('p', `Spotlight: ${PIECES[spotlight].name}, twice, two ways.`) : null
    ),
    streakLine(),
    best,
    community,
    ...(yesterday ? [yesterday] : []),
    ...(fail ? [fail] : []),
    h(
      'div.actions',
      h('button.go', { type: 'button', onclick: () => startDaily() }, p.best === null ? "Climb today's course" : 'Climb again'),
      sharedGhost &&
        h('button.plain', { type: 'button', onclick: () => startDaily([sharedGhost!]) }, `Race ${sharedGhost.name}'s run (${seconds(sharedGhost.ticks)} s)`),
      h(
        'div.row3',
        h('button.plain', { type: 'button', onclick: () => showBoard('today') }, 'Top times'),
        h('button.plain', { type: 'button', onclick: () => showRooms() }, 'Rooms'),
        h('button.plain', { type: 'button', onclick: () => showWardrobe() }, 'Wardrobe')
      )
    ),
    h(
      'div.foot',
      h('button.link', { type: 'button', onclick: () => showHelp() }, 'How to play'),
      h('button.link', { type: 'button', onclick: () => showGhostCode() }, 'Race a ghost code'),
      past ? h('button.link', { type: 'button', onclick: () => { viewingPast = true; showHome(); } }, `Day ${past.number}'s course`) : null,
      p.signedIn
        ? h('button.link', { type: 'button', onclick: toggleSound }, isMuted() ? 'Sound off' : 'Sound on')
        : h('button.link', { type: 'button', onclick: () => showLoginPrompt() }, 'Log in to save times')
    )
  );
  home.hidden = false;
}

// ---------- An earlier day's post ----------

function showPastHome(p: PastDay): void {
  const mod = MODS[p.spec.mod];
  const spotlight = spotlightOf(planPieces(p.spec));
  const top = p.podium[0];
  $('home').replaceChildren(
    h('div.title-row', h('h1', 'Daily Peak'), h('span.kicker', `Day ${p.number} · closed`)),
    h(
      'div.twist',
      h('p', h('b', mod.name), ` · ${mod.detail}`),
      h('p', `Finale: ${PIECES[p.spec.finale].name}${p.finaleVotes ? `, picked by ${plural(p.finaleVotes, 'vote')}` : ''}.`),
      spotlight ? h('p', `Spotlight: ${PIECES[spotlight].name}, twice, two ways.`) : null
    ),
    h('p.stat-line', p.finishers ? `${plural(p.finishers, 'climber')} reached the summit on day ${p.number}.` : `Nobody reached the summit on day ${p.number}.`),
    ...(top ? [h('p.stat-line.crowned', h('span.crowned-face', avatar(top), crown()), `Top climber: ${top.name}, ${seconds(top.value)} s.`)] : []),
    h('p.stat-line.muted', `This day has closed. Its course stays here to climb for fun; times are not ranked. Today is day ${day.number}.`),
    h(
      'div.actions',
      h('button.go', { type: 'button', onclick: () => { viewingPast = false; showHome(); } }, `Climb today's course (day ${day.number})`),
      h('button.plain', { type: 'button', onclick: () => void startDaily() }, `Climb day ${p.number} for fun`)
    ),
    h('div.foot', h('button.link', { type: 'button', onclick: () => showHelp() }, 'How to play'))
  );
  $('home').hidden = false;
}

function showPastDone(p: PastDay, ticks: number): void {
  const top = p.podium[0];
  openSheet(
    h('p.kicker', `Day ${p.number} · not ranked`),
    h('p.big-time', clockText(ticks)),
    h('p.muted', top ? `Day ${p.number}'s top time was ${seconds(top.value)} s, by ${top.name}.` : `Day ${p.number} has closed, so this time is not saved.`),
    h(
      'div.actions',
      h('button.go', { type: 'button', onclick: () => { viewingPast = false; showHome(); } }, `Climb today's course (day ${day.number})`),
      h('div.row2', h('button.plain', { type: 'button', onclick: restart }, 'Climb again'), h('button.plain', { type: 'button', onclick: showHome }, 'Back'))
    )
  );
}

// ---------- Fail of the day ----------

const PLACES: Record<string, string> = { start: 'the start pad', corner: 'a corner', summit: 'the summit steps' };

/** "fell 14 m off Hammer walk", "got knocked off Sweeper, 9 m up", "walked off the start pad". */
function failWords(f: FailOfDay): string {
  const place = f.piece ? (f.piece in PIECES ? PIECES[f.piece as PieceId].name : PLACES[f.piece]) : undefined;
  if (f.knocked) return `got knocked off${place ? ` ${place}` : ''}${f.height >= 2 ? `, ${f.height} m up` : ''}`;
  if (f.height < 2) return `walked off ${place ?? 'the edge'}`;
  return `fell ${f.height} m off ${place ?? 'the course'}`;
}

const FAIL_TAIL_TICKS = T.respawnTicks + 40;

function watchFail(f: FailOfDay): void {
  const inputs = decodeReplay(f.replay);
  if (!inputs) return note('That replay could not be read.');
  watching = f;
  mode = 'watch';
  closeSheet();
  $('home').hidden = true;
  useCourse(f.spec);
  run.closeUp = false;
  run.setHooks({ onFall: () => callout('Whoops!', true, 900) });
  run.setGhosts([]);
  run.setLook(f.look);
  showHud(true);
  document.body.classList.add('watching');
  $('clock').textContent = 'Fail of the day';
  setHudBase(`${f.name} · yesterday's course`);
  run.playRecording(inputs, f.from);
}

function endWatch(): void {
  const f = watching;
  if (!f) return;
  run.phase = 'done';
  openSheet(
    h('div.title-row', h('p.kicker', 'Fail of the day'), avatar(f)),
    h('p.fail-big', `${f.name} ${failWords(f)}.`),
    h('p.muted', "Picked from yesterday's falls, among climbers who said yes to Fail of the day."),
    h(
      'div.actions',
      h('button.go', { type: 'button', onclick: () => watchFail(f) }, 'Watch again'),
      h('div.row2', h('button.plain', { type: 'button', onclick: startFromWatch }, 'Climb today'), h('button.plain', { type: 'button', onclick: showHome }, 'Home'))
    )
  );
}

function startFromWatch(): void {
  showHome();
  void startDaily();
}

async function toggleFails(on: boolean): Promise<boolean> {
  const r = await call<{ fails: boolean }>('fails', { on });
  if (failed(r)) {
    note('Could not change that.');
    return day.player.fails;
  }
  day.player.fails = r.fails;
  note(r.fails ? 'Your falls can be picked for Fail of the day.' : 'Your falls stay private.');
  return r.fails;
}

function failsOptIn(): HTMLElement {
  const box = h('input', { type: 'checkbox', id: 'fails-opt' }) as HTMLInputElement;
  box.checked = day.player.fails;
  box.addEventListener('change', async () => {
    box.disabled = true;
    box.checked = await toggleFails(box.checked);
    box.disabled = false;
  });
  return h('label.optin', { for: 'fails-opt' }, box, h('span', 'Let my falls be picked for Fail of the day. Your name shows with the replay.'));
}

function toggleSound(e: Event): void {
  setMuted(!isMuted());
  (e.target as HTMLElement).textContent = isMuted() ? 'Sound off' : 'Sound on';
}

function showHelp(): void {
  openSheet(
    h('div.sheet-head', h('h2', 'How to play'), h('button.chip', { type: 'button', onclick: showHome }, 'Close')),
    h('p', 'Climb from the start pad to the summit gate. Your time is checked by replaying your moves, so only real runs count.'),
    h('h3', 'Controls'),
    h('p', 'Phone: drag on the left half to move, Jump and Dive on the right. Drag on the right half to look around.'),
    h('p', 'Keyboard: WASD or arrows, Space to jump, Shift to dive, R to restart.'),
    h('p', 'Hold Jump for a higher jump. Dive gives a forward burst, once per jump.'),
    h('h3', 'Each day'),
    h('p', 'A new course every day at 00:00 UTC, with a weekday twist. Climb as often as you like: your best time counts.'),
    h('p', 'Reaching the summit once keeps your streak. Every 7 days of streak saves a freeze for one missed day.'),
    h('p', "Finishers pick tomorrow's finale. The pick is sealed until the new day."),
    h('h3', 'Ghosts and rooms'),
    h('p', "See-through climbers are other players' real runs. Share yours with a code, or make a room to race friends on one course.")
  );
}

// ---------- Daily runs ----------

function hooksFor(kind: 'daily' | 'room') {
  return {
    onCountdown: (n: number) => callout(String(n), false, 0),
    onGo: () => callout('Climb!', false, 650),
    onCheckpoint: (i: number, of: number) => {
      splitCallout(i, of, kind);
      bump($('clock'));
      if (kind === 'daily' && i === of - 2 && !run.practice && !viewingPast) finaleBanner();
      $('tutorial').hidden = true;
      if (kind === 'room' && room) void call('room/progress', { code: room.code, checkpoint: i + 1, of: of + 1 });
    },
    onFall: () => callout('Whoops', true, 500),
    onNearMiss: () => callout('Close one!', true, 800),
    onSummit: (ticks: number, replay: string, body: Body) => {
      lastBody = body;
      lastReplay = replay;
      $('clock').textContent = clockText(ticks);
      document.body.classList.add('summited');
      $('banner').hidden = true;
      $('tutorial').hidden = true;
      bump($('clock'));
      callout('Summit!', false, 1200);
      if (kind === 'room' && room) void finishRoomRun(replay, ticks);
      else if (run.practice) setTimeout(() => showPracticeDone(ticks), 900);
      else if (viewingPast && past) setTimeout(() => showPastDone(past!, ticks), 900);
      else void finishDaily(replay, ticks);
    },
  };
}

async function startDaily(ghosts?: Ghost[]): Promise<void> {
  mode = 'daily';
  closeSheet();
  $('home').hidden = true;
  const old = pastView();
  useCourse(old ? old.spec : day.spec);
  run.closeUp = false;
  run.setHooks(hooksFor('daily'));
  run.setGhosts([]);
  showHud(true);
  setHudBase(`${dayLabel()} · ${MODS[day.spec.mod].name}`);
  const fly = !flown.has(courseKey) && !run.practice;
  flown.add(courseKey);
  run.start(2.4, fly);
  if (fly) callout(old ? `Day ${old.number}'s climb` : 'Today\'s climb', true, 0);
  showTutorial();
  if (old && !run.practice) {
    // A closed day: no ghosts, splits or ranking, just the course.
    setHudBase(`Day ${old.number} · closed, not ranked`);
    return;
  }
  if (run.practice) {
    // Ghosts start at the bottom, so a practice run from a checkpoint goes alone.
    setHudBase(`Practice from checkpoint ${run.startCheckpoint + 1} · not ranked`);
    return;
  }
  const list = ghosts ?? (await loadGhosts());
  loadSplits(list);
  if ((run.phase === 'countdown' || run.phase === 'flyover') && mode === 'daily') {
    run.setGhosts(list);
    if (run.ghostCount) setHudBase(`${dayLabel()} · racing ${plural(run.ghostCount, 'ghost')}`);
  }
}

/** Splits to beat: from your best run's ghost, or the last best this browser remembers. */
function loadSplits(ghosts: Ghost[]): void {
  const mine = ghosts.find((g) => g.label === 'Your best');
  const inputs = mine ? decodeReplay(mine.replay) : null;
  if (inputs) bestSplits = checkpointTicks(run.world, inputs);
  else {
    try {
      bestSplits = JSON.parse(remember.get(`splits:${day.spec.seed}`) ?? '[]') as number[];
    } catch {
      bestSplits = [];
    }
  }
}

function splitCallout(i: number, of: number, kind: 'daily' | 'room'): void {
  const label = i + 1 >= of ? 'Last checkpoint' : 'Checkpoint';
  const best = kind === 'daily' && !run.practice && !viewingPast ? bestSplits[i] : undefined;
  const now = run.splits[i];
  const el = $('callout');
  el.classList.remove('ahead', 'behind');
  if (best === undefined || now === undefined) return callout(label, true);
  const d = (now - best) / TICK_RATE;
  // The sign carries the meaning; colour only backs it up.
  el.classList.add(d <= 0 ? 'ahead' : 'behind');
  callout(`${label} ${d <= 0 ? '−' : '+'}${Math.abs(d).toFixed(2)} s`, true, 1100);
}

function finaleBanner(): void {
  const name = PIECES[day.spec.finale].name;
  const banner = $('banner');
  banner.replaceChildren(h('b', `Finale next: ${name}`), day.finaleVotes ? h('span', `Picked by the subreddit, ${plural(day.finaleVotes, 'vote')}`) : h('span', `Vote for tomorrow's after you finish`));
  banner.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(() => (banner.hidden = true), 2800);
}

/** Replay a short CSS bump on an element. */
function bump(el: HTMLElement): void {
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

/** Count a time up from zero, so the result lands with a little weight. */
function countUp(el: HTMLElement, ticks: number): void {
  if (reducedMotion()) return;
  const start = performance.now();
  const length = 650;
  const tick = (now: number) => {
    if (!el.isConnected) return;
    const t = Math.min(1, (now - start) / length);
    const e = 1 - Math.pow(1 - t, 3);
    el.textContent = clockText(Math.round(ticks * e));
    if (t < 1) requestAnimationFrame(tick);
    else bump(el);
  };
  el.textContent = clockText(0);
  requestAnimationFrame(tick);
}

function setHudBase(text: string): void {
  hudBase = text;
  renderHudSub();
}

function renderHudSub(): void {
  const m = day.community.metres;
  $('hud-sub').textContent = m > 0 ? `${hudBase} · ${m.toLocaleString('en-US')} m climbed today` : hudBase;
}

function communityText(): string {
  const { metres, climbs } = day.community;
  return metres > 0
    ? `The subreddit has climbed ${metres.toLocaleString('en-US')} m today in ${plural(climbs, 'climb')}.`
    : 'Every summit adds to the subreddit\'s climb today.';
}

function onDayMessage(msg: DayMessage): void {
  if (msg.type !== 'climb') return;
  day.community = msg.community;
  const line = document.getElementById('community');
  if (line) {
    line.textContent = communityText();
    line.hidden = false;
  }
  if (mode !== 'home') renderHudSub();
  else if (msg.name !== day.player.name) note(`${msg.name} reached the summit: ${seconds(msg.ticks)} s.`);
}

async function loadGhosts(): Promise<Ghost[]> {
  const result = await call<{ ghosts: Ghost[] }>('ghosts');
  return failed(result) ? [] : result.ghosts;
}

/** Unranked runs from one checkpoint, to drill a hard part. Restart repeats the same part. */
function startPractice(at: number): void {
  if (!run.world.checkpoints[at]) return;
  run.reset(at);
  void startDaily();
}

/** Back to a normal, ranked climb from the start pad. */
function startRanked(): void {
  run.reset(-1);
  void startDaily();
}

/** One chip per checkpoint, for the finish and practice cards. */
function practicePicker(): HTMLElement | null {
  const n = run.world.checkpoints.length;
  if (!n) return null;
  return h(
    'div.practice',
    h('p.muted', 'Practise one part, unranked'),
    h(
      'div.cps',
      ...Array.from({ length: n }, (_, i) =>
        h('button.plain', { type: 'button', 'aria-label': `Practise from checkpoint ${i + 1}`, onclick: () => startPractice(i) }, String(i + 1))
      )
    )
  );
}

function restart(): void {
  if (mode === 'daily') void startDaily();
  else if (mode === 'room' && room) void startRoomRun(0);
}

async function refreshState(): Promise<void> {
  const fresh = await call<DayState>('state');
  if (!failed(fresh)) {
    serverOffset = fresh.now - Date.now();
    const respec = JSON.stringify(fresh.spec) !== JSON.stringify(day.spec);
    day = fresh;
    if (respec && mode === 'home') showHome();
  }
}

function showPracticeDone(ticks: number): void {
  // Ticks count from the checkpoint, so this is how long the part took.
  openSheet(
    h('p.kicker', `Practice from checkpoint ${run.startCheckpoint + 1}`),
    h('p.big-time', clockText(ticks)),
    h('p.muted', 'Practice runs are not ranked.'),
    h(
      'div.actions',
      h('button.go', { type: 'button', onclick: restart }, 'Same part again'),
      h('div.row2', h('button.plain', { type: 'button', onclick: startRanked }, 'Ranked climb'), h('button.plain', { type: 'button', onclick: showHome }, 'Home'))
    ),
    practicePicker()
  );
}

async function finishDaily(replay: string, ticks: number): Promise<void> {
  const result = await call<RunResult>('run', { replay });
  await new Promise((done) => setTimeout(done, 700));
  if (mode !== 'daily') return;
  if (failed(result)) {
    openSheet(
      h('p.kicker', 'Summit'),
      h('p.big-time', clockText(ticks)),
      h('p', result.error === 'too-fast' ? 'That was quick. Wait a moment and save again.' : 'This run could not be saved.'),
      h(
        'div.actions',
        h('button.go', { type: 'button', onclick: () => void finishDaily(replay, ticks) }, 'Try saving again'),
        h('button.plain', { type: 'button', onclick: restart }, 'Climb again')
      )
    );
    return;
  }
  if (result.newBest && result.saved && day.player.best !== null) play('best');
  if (result.newBest) {
    bestSplits = [...run.splits];
    remember.set(`splits:${day.spec.seed}`, JSON.stringify(run.splits));
  }
  day.community = result.community;
  showFinish(result);
  void refreshState();
}

function voteBlock(vote: NonNullable<RunResult['vote']>): HTMLElement {
  const box = h('div.vote');
  const render = (mine: PieceId | null) => {
    if (mine) {
      box.replaceChildren(h('p', h('b', "Tomorrow's finale: "), `you picked ${PIECES[mine].name}. Sealed until 00:00 UTC.`));
      return;
    }
    box.replaceChildren(
      h('h3', "Pick tomorrow's finale"),
      h('p.muted', 'One vote each. The most votes goes last on tomorrow\'s course.'),
      h(
        'div.options',
        ...vote.options.map((id) =>
          h(
            'button.plain',
            {
              type: 'button',
              onclick: async () => {
                const r = await call<{ mine: PieceId }>('vote', { piece: id });
                if (!failed(r)) render(r.mine);
                else if (r.error === 'voted') note('You already picked one.');
                else note('Could not save your pick.');
              },
            },
            PIECES[id].name,
            h('small', PIECE_HINT[id])
          )
        )
      )
    );
  };
  render(vote.mine);
  return box;
}

function showFinish(r: RunResult): void {
  lastResult = r;
  const body = lastBody;
  const facts: (HTMLElement | null)[] = [];
  if (!r.saved) facts.push(h('li', 'Guest run: not saved.'));
  else {
    facts.push(h('li', r.newBest ? (r.best === r.ticks && r.total > 0 ? 'Your best today.' : 'New best.') : `Your best today: ${seconds(r.best)} s.`));
    if (r.rank) facts.push(h('li', `#${r.rank} of ${r.total} today.`));
    if (r.streakUp) facts.push(h('li', flame(true), `${plural(r.streak, 'day')} streak${r.freezeUsed ? '. A freeze covered the missed day' : ''}.`));
  }
  if (body && (body.falls || body.hits)) {
    const bits = [body.falls ? plural(body.falls, 'fall') : '', body.hits ? plural(body.hits, 'knock') : ''].filter(Boolean);
    facts.push(h('li.muted', bits.join(', ') + '.'));
  }
  const time = h('p.big-time', clockText(r.ticks));
  openSheet(
    h('div.title-row', h('p.kicker', 'Summit'), medalBadge(r.medal)),
    time,
    h('ul.facts', ...facts),
    r.unlocked.length ? h('p.unlock', `Unlocked: ${r.unlocked.join(', ')}. Try it in the wardrobe.`) : null,
    h(
      'div.actions',
      h('button.go', { type: 'button', onclick: restart }, 'Climb again'),
      r.saved
        ? h('div.row2', h('button.plain', { type: 'button', onclick: () => void shareRun(r) }, 'Share my ghost'), h('button.plain', { type: 'button', onclick: () => copyTime(r) }, 'Copy my time'))
        : h('button.plain', { type: 'button', onclick: () => showLoginPrompt() }, 'Log in to save runs and streaks'),
      h('div.row2', h('button.plain', { type: 'button', onclick: () => showBoard('today') }, 'Top of the day'), h('button.plain', { type: 'button', onclick: showHome }, 'Home'))
    ),
    r.vote ? voteBlock(r.vote) : null,
    r.saved ? failsOptIn() : null,
    practicePicker()
  );
  if (!finishShown.has(r)) {
    finishShown.add(r);
    countUp(time, r.ticks);
    document.querySelector('#sheet .medal')?.classList.add('stamp');
  }
}

/** Results whose card has already animated in, so going back to the card doesn't replay it. */
const finishShown = new WeakSet<RunResult>();

let shareCode: string | null = null;

async function getShareCode(): Promise<string | null> {
  if (shareCode) return shareCode;
  const r = await call<{ code: string }>('share', {});
  if (failed(r)) return null;
  shareCode = r.code;
  return shareCode;
}

/** The ghost code, shown big so it can be read or selected even where copying is blocked. */
async function shareRun(r: RunResult): Promise<void> {
  const code = await getShareCode();
  if (!code) return note('Could not make a ghost code.');
  const text = `Race my Daily Peak ghost on ${dayLabel().toLowerCase()}: ${seconds(r.best)} s. Code ${code}.`;
  const ok = await copy(text);
  openSheet(
    h('div.sheet-head', h('h2', 'Race my ghost'), h('button.chip', { type: 'button', onclick: () => showFinish(r) }, 'Back')),
    h('p', ok ? 'Copied. Paste it in the comments; anyone can race your run today with this code:' : 'Anyone can race your run today with this code. Press and hold it to copy:'),
    h('p.code.selectable', code),
    h('p.unlock.selectable', text),
    h(
      'div.actions',
      h(
        'div.row2',
        h('button.go', { type: 'button', onclick: async () => note((await copy(text)) ? 'Copied.' : 'Press and hold the code to copy it.') }, 'Copy again'),
        h('button.plain', { type: 'button', onclick: () => void shareSheet(text, code) }, 'Share')
      ),
      context.postId
        ? h('button.plain', { type: 'button', onclick: () => navigateTo(`https://www.reddit.com/r/${context.subredditName}/comments/${context.postId!.replace('t3_', '')}`) }, 'Open comments')
        : null
    )
  );
}

async function shareSheet(text: string, code: string): Promise<void> {
  try {
    await showShareSheet({ title: 'Race my ghost', text, data: code });
  } catch {
    note('Sharing is not available here. Copy the code instead.');
  }
}

/** Copy to the clipboard; Reddit's frame can block the async API, so fall back to a selected textarea. */
async function copy(text: string): Promise<boolean> {
  try {
    // A blocked clipboard can leave the promise pending forever; give up after a moment.
    await Promise.race([
      navigator.clipboard.writeText(text),
      new Promise((_, reject) => setTimeout(() => reject(new Error('clipboard timeout')), 700)),
    ]);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
    document.body.append(area);
    area.select();
    area.setSelectionRange(0, text.length);
    let ok: boolean;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/** Six letters from a pasted line ("... Race my ghost: abc234", "Code abc234.") or the bare code. */
function parseGhostCode(value: string): string | null {
  const v = value.trim().toLowerCase();
  const m = v.match(/(?:code|ghost)\W*([a-z0-9]{6})\b/) ?? v.match(/^([a-z0-9]{6})$/);
  return m ? m[1]! : null;
}

function showGhostCode(): void {
  const input = h('input.code-input', { type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'abc234', 'aria-label': 'Ghost code' }) as HTMLInputElement;
  const race = async () => {
    const code = parseGhostCode(input.value);
    if (!code) return note('Type the six-letter code from the comment.');
    const g = await call<{ ghost: Ghost }>(`ghost?code=${encodeURIComponent(code)}`);
    if (failed(g)) return note(g.error === 'old-course' ? 'That ghost climbed an older course.' : 'No ghost with that code today.');
    sharedGhost = g.ghost;
    void startDaily([g.ghost]);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void race();
  });
  openSheet(
    h('div.sheet-head', h('h2', 'Race a ghost code'), h('button.chip', { type: 'button', onclick: showHome }, 'Back')),
    h('p', 'Saw a ghost code in the comments? Paste it here (the whole comment works too) and race that run on today\'s course.'),
    input,
    h('div.actions', h('button.go', { type: 'button', onclick: () => void race() }, 'Race this ghost'))
  );
  input.focus();
}

async function copyTime(r: RunResult): Promise<void> {
  const code = await getShareCode();
  const line = `Daily Peak ${dayLabel().toLowerCase()}: ${seconds(r.best)} s, ${r.medal}.${code ? ` Race my ghost: ${code}` : ''}`;
  const ok = await copy(line);
  openSheet(
    h('div.sheet-head', h('h2', ok ? 'Copied' : 'Your line'), h('button.chip', { type: 'button', onclick: () => showFinish(r) }, 'Back')),
    h('p.unlock.selectable', line),
    h('p', ok ? 'Paste it in the comments. Nothing is posted for you.' : 'Copying is blocked here: press and hold the line to select it, then paste it in the comments.'),
    h(
      'div.actions',
      context.postId
        ? h('button.go', { type: 'button', onclick: () => navigateTo(`https://www.reddit.com/r/${context.subredditName}/comments/${context.postId!.replace('t3_', '')}`) }, 'Open comments')
        : null
    )
  );
}

// ---------- Leaderboard ----------

async function showBoard(tab: 'today' | 'streak' | 'room'): Promise<void> {
  const tabs = h(
    'div.tabs',
    { role: 'tablist' },
    ...((room ? ['today', 'streak', 'room'] : ['today', 'streak']) as ('today' | 'streak' | 'room')[]).map((t) =>
      h('button', { type: 'button', role: 'tab', 'aria-selected': String(t === tab), onclick: () => void showBoard(t) }, t === 'today' ? 'Today' : t === 'streak' ? 'Streaks' : 'Room')
    )
  );
  const list = h('ol.board');
  const back = mode === 'home' ? showHome : () => (lastBody ? showFinishAgain() : showHome());
  openSheet(h('div.sheet-head', h('h2', 'Top of the day'), h('button.chip', { type: 'button', onclick: back }, 'Back')), tabs, list, h('p.empty', 'Loading'));
  let rows: Row[];
  let mine: Row | null = null;
  if (tab === 'room' && room) rows = room.board;
  else {
    const r = await call<LeaderboardResult>(`leaderboard?board=${tab}`);
    if (failed(r)) {
      list.nextElementSibling!.textContent = 'Could not load the board.';
      return;
    }
    rows = r.rows;
    mine = r.mine;
  }
  const value = (row: Row) => (tab === 'streak' ? plural(row.value, 'day') : `${seconds(row.value)} s`);
  const item = (row: Row) =>
    h(`li${row.me ? '.me' : ''}`, h(`span.rank${row.rank <= 3 && row.rank > 0 ? `.top.r${row.rank}` : ''}`, row.rank > 0 ? String(row.rank) : '–'), avatar(row), h('span.name', row.name), h('span.value', value(row)));
  // The top three stand on a podium with their avatars; everyone else is a row.
  const top = rows.filter((r) => r.rank >= 1 && r.rank <= 3);
  list.before(podium(top, value));
  list.replaceChildren(...rows.filter((r) => !top.includes(r)).map(item));
  if (mine && !rows.some((r) => r.me)) list.append(item(mine));
  const empty = list.nextElementSibling as HTMLElement;
  empty.textContent = rows.length ? '' : tab === 'streak' ? 'No streaks yet. Reach the summit to start one.' : 'Nobody has reached the summit yet. Be first.';
  empty.hidden = rows.length > 0;
}

/** Second, first, third: the leader stands tallest in the middle. */
function podium(top: Row[], value: (row: Row) => string): HTMLElement | string {
  if (!top.length) return '';
  const spot = (rank: number) => {
    const row = top.find((r) => r.rank === rank);
    if (!row) return h(`div.spot.r${rank}.vacant`, h('div.step', String(rank)));
    return h(
      `div.spot.r${rank}${row.me ? '.me' : ''}`,
      h('span.podium-face', avatar(row), rank === 1 ? crown() : null),
      h('span.name', row.name),
      h('span.value', value(row)),
      h('div.step', String(rank))
    );
  };
  return h('div.podium', spot(2), spot(1), spot(3));
}

let lastResult: RunResult | null = null;
function showFinishAgain(): void {
  if (lastResult) showFinish(lastResult);
  else showHome();
}

// ---------- Wardrobe ----------

function showWardrobe(): void {
  run.reset();
  run.closeUp = true;
  run.cheer();
  const p = day.player;
  const has = new Set(p.owned);
  let look: Look = { ...p.look };
  let lockedNote = h('p.locked-note');
  const apply = async (next: Look) => {
    look = next;
    run.setLook(look);
    run.cheer();
    render();
    if (!p.signedIn) return;
    const r = await call<{ look: Look }>('look', look);
    if (!failed(r)) {
      day.player.look = r.look;
      run.setLook(r.look);
    }
  };
  const lockedClick = (how: string) => {
    lockedNote.textContent = how;
  };
  const sheet = openSheet();
  const render = () => {
    lockedNote = h('p.locked-note', p.signedIn ? 'Locked items show how to earn them.' : 'Log in to keep your look and earn more.');
    sheet.replaceChildren(
      h('div.sheet-head', h('h2', 'Wardrobe'), h('button.chip', { type: 'button', onclick: () => { run.closeUp = false; showHome(); } }, 'Done')),
      h('h3', 'Colour'),
      h(
        'div.swatches',
        ...COLORS.map((c) => {
          const owned = has.has(c.id);
          return h('button.swatch', {
            type: 'button',
            style: `background:${c.hex}`,
            'aria-label': owned ? c.name : `${c.name}, locked: ${c.how}`,
            'aria-pressed': String(look.color === c.id),
            onclick: () => (owned ? void apply({ ...look, color: c.id }) : lockedClick(`${c.name}: ${c.how}.`)),
            ...(owned ? {} : { 'aria-disabled': 'true', class: 'swatch locked' }),
          });
        })
      ),
      h('h3', 'Hat'),
      h(
        'div.items',
        ...HATS.map((hat) => {
          const owned = has.has(hat.id);
          return h(
            'button.item',
            {
              type: 'button',
              ...(owned ? {} : { class: 'item locked', 'aria-label': `${hat.name}, locked` }),
              'aria-pressed': String(look.hat === hat.id),
              onclick: () => (owned ? void apply({ ...look, hat: hat.id }) : lockedClick(`${hat.name}: ${hat.how}.`)),
            },
            owned ? null : lock(),
            hat.name
          );
        })
      ),
      h('h3', 'Face'),
      h('div.items', ...FACES.map((f) => h('button.item', { type: 'button', 'aria-pressed': String(look.face === f.id), onclick: () => void apply({ ...look, face: f.id }) }, f.name))),
      lockedNote,
      p.signedIn
        ? h(
            'div.toggle',
            h('span', 'Show your streak as subreddit flair'),
            h('button.plain', { type: 'button', onclick: toggleFlair }, p.flair ? 'Remove' : 'Show')
          )
        : '',
      p.signedIn
        ? h(
            'div.toggle',
            h('span', 'Let my falls be picked for Fail of the day'),
            h(
              'button.plain',
              {
                type: 'button',
                onclick: async (e: Event) => {
                  const on = await toggleFails(!day.player.fails);
                  (e.target as HTMLElement).textContent = on ? 'Turn off' : 'Allow';
                },
              },
              p.fails ? 'Turn off' : 'Allow'
            )
          )
        : h('button.link', { type: 'button', onclick: () => showLoginPrompt() }, 'Log in')
    );
  };
  render();
}

async function toggleFlair(e: Event): Promise<void> {
  const on = !day.player.flair;
  const r = await call<{ flair: boolean }>('flair', { on });
  if (failed(r)) return note(r.error === 'flair-in-use' ? 'You already have other flair here, so it was left alone.' : 'Could not change flair.');
  day.player.flair = r.flair;
  (e.target as HTMLElement).textContent = r.flair ? 'Remove' : 'Show';
  note(r.flair ? 'Flair on.' : 'Flair removed.');
}

// ---------- Rooms ----------

function showRooms(): void {
  if (!day.player.signedIn) {
    openSheet(
      h('div.sheet-head', h('h2', 'Rooms'), h('button.chip', { type: 'button', onclick: showHome }, 'Back')),
      h('p', 'Rooms put friends on one course with their own board. They need a Reddit login.'),
      h('div.actions', h('button.go', { type: 'button', onclick: () => showLoginPrompt() }, 'Log in'))
    );
    return;
  }
  if (room) return showRoom();
  const input = h('input.code-input', { type: 'text', inputmode: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'maple-otter-nine', 'aria-label': 'Room code' }) as HTMLInputElement;
  const join = async () => {
    const code = input.value.trim();
    if (!code) return note('Type the three-word code.');
    const r = await call<RoomState>('room/join', { code });
    if (failed(r)) return note(r.error === 'not-found' ? 'No room with that code.' : r.error === 'room-full' ? 'That room is full.' : 'Could not join.');
    enterRoom(r);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void join();
  });
  const make = async (fresh: boolean) => {
    const r = await call<RoomState>('room', { fresh });
    if (failed(r)) return note('Could not make a room.');
    enterRoom(r);
  };
  openSheet(
    h('div.sheet-head', h('h2', 'Rooms'), h('button.chip', { type: 'button', onclick: showHome }, 'Back')),
    h('p', 'Race friends on one course. Start together, or run whenever and race each other\'s ghosts. Rooms last a day.'),
    h('div.actions', h('div.row2', h('button.go', { type: 'button', onclick: () => void make(false) }, "Today's course"), h('button.go', { type: 'button', onclick: () => void make(true) }, 'A new course'))),
    h('h3', 'Have a code?'),
    input,
    h('div.actions', h('button.plain', { type: 'button', onclick: () => void join() }, 'Join room'))
  );
}

function enterRoom(r: RoomState): void {
  if (room && room.code !== r.code) leaveRoom(false);
  const first = !room;
  room = r;
  serverOffset = r.now - Date.now();
  if (first) {
    connectRealtime({
      channel: roomChannel(r.code),
      onMessage: (msg) => onRoomMessage(msg as unknown as RoomMessage),
    });
  }
  useCourse(r.spec);
  if (r.startAt > serverNow()) void startRoomRun(r.startAt);
  else showRoom();
}

function leaveRoom(home = true): void {
  if (room) disconnectRealtime(roomChannel(room.code));
  room = null;
  if (home) showHome();
}

const racers = new Map<string, { checkpoint: number; of: number }>();

function renderRacers(): void {
  const list = $('racers');
  list.replaceChildren(
    ...[...racers.entries()].slice(0, 6).map(([name, p]) => h('li', h('span', name), h('span.bar', h('i', { style: `width:${Math.round((p.checkpoint / Math.max(1, p.of)) * 100)}%` }))))
  );
  list.hidden = racers.size === 0 || mode !== 'room';
}

function onRoomMessage(msg: RoomMessage): void {
  if (!room) return;
  switch (msg.type) {
    case 'lobby':
      room.players = msg.players;
      if (mode !== 'room' && !$('sheet').hidden) showRoom();
      break;
    case 'start':
      room.round = msg.round;
      room.spec = msg.spec;
      room.startAt = msg.startAt;
      room.board = [];
      racers.clear();
      if (run.phase !== 'running' || mode !== 'room') void startRoomRun(msg.startAt);
      break;
    case 'progress':
      if (msg.name !== day.player.name) {
        racers.set(msg.name, { checkpoint: msg.checkpoint, of: msg.of });
        renderRacers();
      }
      break;
    case 'result':
      room.board = msg.board;
      if (msg.name !== day.player.name) {
        racers.set(msg.name, { checkpoint: 1, of: 1 });
        renderRacers();
        note(`${msg.name} reached the summit: ${seconds(msg.ticks)} s.`);
      }
      if (mode !== 'room' && !$('sheet').hidden) showRoom();
      break;
  }
}

function showRoom(): void {
  if (!room) return showRooms();
  mode = 'home';
  showHud(false);
  $('home').hidden = true;
  useCourse(room.spec);
  run.closeUp = false;
  run.reset();
  const r = room;
  const invite = `Join my Daily Peak room: ${r.code}`;
  openSheet(
    h('div.sheet-head', h('h2', 'Room'), h('button.chip', { type: 'button', onclick: () => leaveRoom() }, 'Leave')),
    h('p.code', r.code),
    h('button.link', { type: 'button', onclick: async () => note((await copy(invite)) ? 'Invite copied.' : invite) }, 'Copy invite'),
    h('h3', `Climbers (${r.players.length} of 8)`),
    h('ul.players', ...r.players.map((p) => h('li', avatar(p), p.name))),
    h('h3', `Round ${r.round}${r.spec.seed === day.spec.seed ? ": today's course" : ': its own course'}`),
    r.board.length
      ? h('ol.board', ...r.board.map((row) => h(`li${row.me ? '.me' : ''}`, h(`span.rank${row.rank <= 3 ? `.top.r${row.rank}` : ''}`, String(row.rank)), avatar(row), h('span.name', row.name), h('span.value', `${seconds(row.value)} s`))))
      : h('p.muted', 'No times this round yet.'),
    h(
      'div.actions',
      r.isHost ? h('button.go', { type: 'button', onclick: () => void hostStart(false) }, 'Start a race for everyone') : h('p.muted', `${r.host} starts races. You can also run any time.`),
      h('div.row2', h('button.plain', { type: 'button', onclick: () => void startRoomRun(0) }, 'Run now'), r.isHost ? h('button.plain', { type: 'button', onclick: () => void hostStart(true) }, 'New course') : h('button.plain', { type: 'button', onclick: () => void showBoard('room') }, 'Room board'))
    )
  );
}

async function hostStart(fresh: boolean): Promise<void> {
  if (!room) return;
  const r = await call<RoomState>('room/start', { code: room.code, fresh });
  if (failed(r)) return note('Could not start.');
  room = r;
  serverOffset = r.now - Date.now();
  racers.clear();
  void startRoomRun(r.startAt);
}

/** `startAt` 0 runs now; otherwise the countdown ends at that server time for everyone. */
async function startRoomRun(startAt: number): Promise<void> {
  if (!room) return;
  mode = 'room';
  closeSheet();
  $('home').hidden = true;
  useCourse(room.spec);
  run.closeUp = false;
  run.setHooks(hooksFor('room'));
  run.setGhosts([]);
  showHud(true);
  setHudBase(`Room ${room.code}`);
  const wait = startAt ? Math.max(0.8, (startAt - serverNow()) / 1000) : 2.4;
  run.start(wait);
  renderRacers();
  const g = await call<{ ghosts: Ghost[] }>(`ghosts?room=${encodeURIComponent(room.code)}`);
  if (!failed(g) && run.phase === 'countdown' && mode === 'room' && !startAt) run.setGhosts(g.ghosts);
}

async function finishRoomRun(replay: string, ticks: number): Promise<void> {
  if (!room) return;
  const r = await call<{ ticks: number; best: number; rank: number; board: Row[] }>('run', { room: room.code, round: room.round, replay });
  await new Promise((done) => setTimeout(done, 700));
  if (!room || mode !== 'room') return;
  if (failed(r)) {
    openSheet(h('p.kicker', 'Summit'), h('p.big-time', clockText(ticks)), h('p', r.error === 'old-course' ? 'A new round started while you climbed, so this one was not counted.' : 'This run could not be saved.'), h('div.actions', h('button.go', { type: 'button', onclick: showRoom }, 'Back to the room')));
    return;
  }
  room.board = r.board;
  openSheet(
    h('div.title-row', h('p.kicker', `Room ${room.code}`), h('span.kicker', `Round ${room.round}`)),
    h('p.big-time', clockText(r.ticks)),
    h('ul.facts', h('li', `#${r.rank} of ${r.board.length} in the room.`), r.best < r.ticks ? h('li', `Your best this round: ${seconds(r.best)} s.`) : null),
    h('ol.board', ...r.board.map((row) => h(`li${row.me ? '.me' : ''}`, h(`span.rank${row.rank <= 3 ? `.top.r${row.rank}` : ''}`, String(row.rank)), avatar(row), h('span.name', row.name), h('span.value', `${seconds(row.value)} s`)))),
    h('div.actions', h('button.go', { type: 'button', onclick: () => void startRoomRun(0) }, 'Run again'), h('button.plain', { type: 'button', onclick: showRoom }, 'Back to the room'))
  );
  void lastReplay;
}

// ---------- Boot and loop ----------

$('restart').addEventListener('click', () => {
  play('tap');
  restart();
});
$('practise').addEventListener('click', () => {
  play('tap');
  if (mode === 'daily' && run.body.checkpoint >= 0) startPractice(run.body.checkpoint);
});
$('touch').addEventListener('pointerdown', () => run?.skipFlyover());
$('quit').addEventListener('click', () => {
  play('tap');
  if (mode === 'room') showRoom();
  else showHome();
});
addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && (mode === 'daily' || mode === 'room') && (e.target as HTMLElement).tagName !== 'INPUT') restart();
  if (e.code === 'KeyP' && mode === 'daily' && !viewingPast && run.phase === 'running' && !run.practice && run.body.checkpoint >= 0) startPractice(run.body.checkpoint);
  if (e.code === 'Escape' && !$('sheet').hidden && mode === 'home') showHome();
});

let devTick: ((now: number, calls: number) => void) | null = null;

function frame(dt: number, now: number): void {
  const active = (mode === 'daily' || mode === 'room') && (run.phase === 'countdown' || run.phase === 'running' || run.phase === 'flyover');
  const c = active ? readControls() : null;
  if (run.flying && c?.active) run.skipFlyover();
  document.body.classList.toggle('flying', run.flying);
  if (run.phase === 'countdown' && $('callout').textContent === "Today's climb") $('callout').textContent = '';
  if (mode === 'watch' && watching && run.phase === 'running') {
    // Slow down around the drop, then hand over to the card once the Wob is back.
    const t = run.body.tick;
    if (t >= watching.tick + FAIL_TAIL_TICKS) endWatch();
    else if (!reducedMotion() && t > watching.tick - 50 && t < watching.tick + 25) dt *= 0.35;
  }
  run.frame(dt, c);
  if ((mode === 'daily' || mode === 'room') && run.phase === 'running') $('clock').textContent = clockText(run.body.tick);
  // Offered once a checkpoint is reached on a ranked daily climb; in practice, Restart repeats the part.
  $('practise').hidden = !(mode === 'daily' && !viewingPast && run.phase === 'running' && !run.practice && run.body.checkpoint >= 0);
  if (mode !== 'home') {
    $('meter-fill').style.height = `${run.climbed * 100}%`;
    $('meter-text').textContent = `${Math.max(0, Math.round(run.body.y))} m`;
  }
  stage.frameFree(active ? null : freeArea(), dt);
  stage.render(dt);
  devTick?.(now, stage.renderer.info.render.calls);
}

/** Centre of the screen area not covered by the open panel, so the Wob stays in view. */
function freeArea(): { x: number; y: number } | null {
  const panel = [$('sheet'), $('home')].find((p) => !p.hidden);
  if (!panel) return null;
  const r = panel.getBoundingClientRect();
  const W = innerWidth;
  const H = innerHeight;
  if (r.width > W * 0.6) return { x: W / 2, y: Math.max(60, r.top) / 2 + 10 };
  if (r.left > W * 0.4) return { x: r.left / 2, y: H / 2 };
  return { x: (r.right + W) / 2, y: H / 2 };
}

let last = performance.now();
let looping = true;
function loop(now: number): void {
  if (!looping) return;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  frame(dt, now);
  requestAnimationFrame(loop);
}
document.addEventListener('visibilitychange', () => {
  if (params.has('film')) return;
  looping = !document.hidden;
  if (looping) {
    last = performance.now();
    requestAnimationFrame(loop);
  }
});

async function boot(): Promise<void> {
  const state = await call<DayState>('state');
  if (failed(state)) {
    $('loading').replaceChildren(
      h('div', { style: 'text-align:center;padding:16px' }, h('p', 'Could not reach the course.'), h('p', { style: 'margin:12px 0' }, h('button.go', { type: 'button', style: 'padding:0 22px', onclick: () => location.reload() }, 'Try again')))
    );
    return;
  }
  day = state;
  serverOffset = state.now - Date.now();
  useCourse(day.spec);
  if (params.has('dev')) devTick = mountDevPanel($('dev'), T);
  try {
    connectRealtime({ channel: dayChannel(day.utcDay), onMessage: (msg) => onDayMessage(msg as unknown as DayMessage) });
  } catch (error) {
    console.error('Live updates unavailable', error);
  }

  // Opened from a shared ghost link.
  let code: string | undefined;
  try {
    code = getShareData();
  } catch {
    code = undefined;
  }
  if (code) {
    const g = await call<{ ghost: Ghost }>(`ghost?code=${encodeURIComponent(code)}`);
    if (!failed(g)) sharedGhost = g.ghost;
    else if (g.error === 'old-course') note('That ghost climbed an older course. Here is today\'s.');
  }
  // An earlier day's post opens that day's course; today's is one tap away.
  const postDay = (context.postData as { utcDay?: number } | undefined)?.utcDay ?? (params.has('day') ? Number(params.get('day')) : undefined);
  if (typeof postDay === 'number' && postDay < day.utcDay) {
    const r = await call<{ past: PastDay | null }>(`past?day=${postDay}`);
    if (!failed(r) && r.past) {
      past = r.past;
      viewingPast = !code;
    }
  }
  $('loading').hidden = true;
  showHome();
  if (params.has('film')) {
    // Dev only: tools/e2e/record.mjs advances the game one fixed frame at a time, for smooth video.
    let filmNow = 0;
    Object.defineProperty(globalThis, '__film', {
      value: (dt: number) => {
        filmNow += dt * 1000;
        frame(dt, filmNow);
      },
    });
  } else requestAnimationFrame(loop);
}

// Read-only view for the browser tests.
Object.defineProperty(globalThis, '__ur', {
  value: { body: () => run?.body, phase: () => run?.phase, mode: () => mode, ticksPerSecond: TICK_RATE },
});

void boot();
