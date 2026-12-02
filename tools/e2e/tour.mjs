// The feature tour for the demo video: one staged "day two" in the preview, then each feature
// recorded frame by frame (30 fps, 1080x1920) as its own clip, in one continuous session.
// Key moments are written to tools/e2e/clips/tour.json so the cut can line shots up with the
// narration.
//
//   npm run build && node tools/e2e/tour.mjs [seed]
//   → tools/e2e/clips/tour-<section>.mp4 and tour.json
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch, sleep, until } from './browser.mjs';
import { CLOCK } from './clock.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const seed = process.argv[2] ?? 'tour-1';
const FPS = 30;
const clips = join(root, 'tools/e2e/clips');
mkdirSync(clips, { recursive: true });

const PORT = 5250 + Math.floor(Math.random() * 40);
const BASE = `http://127.0.0.1:${PORT}`;
const backend = spawn(
  process.execPath,
  [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'tools/preview/vitest.config.ts'],
  { cwd: root, env: { ...process.env, PREVIEW_PORT: String(PORT) }, stdio: 'ignore' }
);
const dev = async (path) => (await fetch(`${BASE}/dev/${path}`)).json();
const visible = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.hidden && e.getClientRects().length > 0; })()`;
/** Click the first visible button (inside `scope`) whose text starts with `label`. */
const press = (label, scope = 'body') =>
  `(() => { const b = [...document.querySelectorAll('${scope} button')].find((x) => x.getClientRects().length && x.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return false; b.click(); return true; })()`;

const marks = {};
let browser;
try {
  await until(async () => {
    try {
      return (await dev('ready')).ok;
    } catch {
      return false;
    }
  }, 'the preview backend', 60_000);

  // Yesterday: five climbers, their finale votes, and one opted-in climber's high fall.
  // The test bot can't finish every course: try seeds until it can finish both days.
  for (let k = 0; ; k++) {
    if (k === 12) throw new Error('no seed where the bots finish both days');
    await dev(`reset?seed=${encodeURIComponent(`${seed}-${k}`)}`);
    const day1 = await dev('botcrowd?n=5');
    const votes = await dev('votes?n=5');
    const day2 = await dev(`peek?finale=${votes.winner}`);
    console.log(`seed ${seed}-${k}: day 1 ${day1.saved}/5, votes ${votes.cast} for ${votes.winner}, day 2 ${day2.finished}/4`);
    if (day1.saved >= 4 && day2.finished >= 3) break;
  }
  console.log('fall', await dev('realfall?as=tumbler'));
  await dev('skip');
  // Today: four of them have already climbed, so there are ghosts, a board and a climb counter.
  console.log('day 2 crowd', await dev('botcrowd?n=4'));

  browser = await launch();
  const tab = await browser.page({ width: 540, height: 960 });
  await tab.on('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  const js = (e) => tab.js(e);

  let section = null;
  let n = 0;
  let film = false;
  const begin = (name) => {
    section = name;
    n = 0;
    rmSync(join(clips, `tour-${name}-frames`), { recursive: true, force: true });
    mkdirSync(join(clips, `tour-${name}-frames`), { recursive: true });
    marks[name] = {};
  };
  const mark = (what) => {
    marks[section][what] = +(n / FPS).toFixed(2);
    console.log(`  ${section}: ${what} at ${(n / FPS).toFixed(2)} s`);
  };
  const frame = async () => {
    await js(`__clock.advance(${1000 / FPS});${film ? ` __film(${1 / FPS});` : ''}`);
    const { data } = await tab.on('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    writeFileSync(join(clips, `tour-${section}-frames`, `${String(n++).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
  };
  const hold = async (seconds) => {
    for (let i = 0; i < Math.round(seconds * FPS); i++) await frame();
  };
  /** Frames until the check passes (checked every few frames), up to a limit. */
  const holdUntil = async (check, seconds, what) => {
    for (let i = 0; i < seconds * FPS; i++) {
      await frame();
      if (i % 3 === 0 && (await js(check))) return true;
    }
    console.log(`  (gave up waiting for ${what})`);
    return false;
  };
  const end = () => {
    const dir = join(clips, `tour-${section}-frames`);
    const mp4 = join(clips, `tour-${section}.mp4`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, '%05d.jpg'), '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2', '-crf', '19', '-pix_fmt', 'yuv420p', mp4]);
    console.log(`${section}: ${n} frames → ${mp4}`);
    writeFileSync(join(clips, 'tour.json'), JSON.stringify(marks, null, 2));
  };

  // 1. The feed card, as it sits in the subreddit.
  await tab.open(`${BASE}/splash.html?as=filmer`);
  await until(() => js(`document.querySelectorAll('#climb path').length > 5`), 'the feed card', 30_000);
  await sleep(600);
  await js('__clock.take()');
  begin('feed');
  await hold(5);
  end();

  // 2. A climb with ghosts, then the summit, the vote, the podium and home.
  await tab.open(`${BASE}/game.html?as=filmer&film&bot`);
  await until(() => js(visible('#home')), 'home', 60_000);
  await until(() => js(`typeof __film === 'function'`), 'film mode', 10_000);
  await sleep(800);
  await js('__clock.take()');
  film = true;
  begin('climb');
  await hold(1);
  await js(press('Climb', '#home'));
  mark('start');
  await holdUntil(`__ur.phase() === 'countdown'`, 12, 'the countdown');
  mark('countdown');
  await holdUntil(`__ur.phase() === 'running'`, 5, 'go');
  mark('go');
  await holdUntil(`__ur.body().checkpoint >= 0`, 40, 'the first checkpoint');
  mark('checkpoint');
  await holdUntil(`!document.getElementById('banner').hidden`, 120, 'the finale banner');
  mark('finale');
  await holdUntil(`__ur.phase() === 'done'`, 60, 'the summit');
  mark('summit');
  await holdUntil(visible('#sheet'), 10, 'the finish card');
  await hold(2.2);
  mark('card');
  await js(`document.querySelector('#sheet .vote')?.scrollIntoView({ block: 'center' })`);
  await hold(0.8);
  await js(press('', '#sheet .vote .options'));
  mark('voted');
  await hold(2.6);
  await js(`document.getElementById('sheet').scrollTop = 0`);
  await js(press('Top of the day', '#sheet'));
  await holdUntil(`document.querySelector('.podium') !== null`, 10, 'the podium');
  mark('podium');
  await hold(3.4);
  await js(press('Back', '#sheet'));
  await hold(0.4);
  await js(press('Home', '#sheet'));
  await holdUntil(visible('#home'), 5, 'home');
  mark('home');
  await hold(5);
  end();

  // 3. Streak, unlocks and the wardrobe.
  begin('wardrobe');
  await js(press('Wardrobe', '#home'));
  await hold(1.4);
  await js(`document.querySelectorAll('#sheet .swatch:not(.locked)')[1]?.click()`);
  await hold(1.2);
  await js(press('Beanie', '#sheet'));
  await hold(1.4);
  await js(press('Cone', '#sheet'));
  await hold(1.4);
  await js(`document.querySelectorAll('#sheet .swatch:not(.locked)')[3]?.click()`);
  await hold(1.4);
  await js(press('Done', '#sheet'));
  await hold(0.6);
  end();

  // 4. Yesterday's Fail of the day.
  begin('fail');
  await hold(0.6);
  await js(press('Watch', '#home'));
  await holdUntil(visible('#sheet'), 30, 'the fail card');
  mark('card');
  await hold(2.6);
  await js(press('Home', '#sheet'));
  await hold(0.4);
  end();

  // 5. A room: the code, then a synced start.
  begin('rooms');
  await js(press('Rooms', '#home'));
  await hold(0.8);
  await js(press("Today's course", '#sheet'));
  await holdUntil(`!!document.querySelector('#sheet .code')`, 10, 'the room code');
  mark('lobby');
  await hold(2.4);
  await js(press('Start a race', '#sheet'));
  await holdUntil(`__ur.phase() === 'running'`, 15, 'the room race');
  mark('race');
  await hold(3.5);
  end();
  await js(`document.getElementById('quit').click()`);
  await sleep(300);
  await js(press('Leave', '#sheet'));
  await sleep(300);

  // 6. Practice from a checkpoint.
  begin('practice');
  await holdUntil(visible('#home'), 5, 'home');
  await js(press('Climb', '#home'));
  await holdUntil(`__ur.phase() === 'running'`, 15, 'the run');
  await holdUntil(`__ur.body().checkpoint >= 2`, 60, 'checkpoint 3');
  await hold(0.6);
  mark('chip');
  await hold(0.8);
  await js(`document.getElementById('practise').click()`);
  mark('practice');
  await holdUntil(`__ur.phase() === 'running'`, 6, 'the practice run');
  await hold(1.8);
  end();
} finally {
  await browser?.close();
  backend.kill();
}
