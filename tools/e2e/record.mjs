// Frame-exact gameplay clips for the demo video. Chrome's virtual clock is stepped 1/30 s at a
// time, so the game loop, timers and CSS animations all advance together however slowly the
// software renderer draws, and every step is saved as a frame. ffmpeg turns them into an MP4.
//
//   npm run build && node tools/e2e/record.mjs <clip> [seed]
//   clips: climb (the bot climbs today's course with ghosts), fail (Fail of the day replay)
//
// Output: tools/e2e/clips/<clip>.mp4 (1080x1920, 30 fps).
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch, sleep, until } from './browser.mjs';
import { CLOCK } from './clock.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const clip = process.argv[2] ?? 'climb';
const seed = process.argv[3] ?? 'video-1';
const FPS = 30;
const frames = join(root, 'tools/e2e/clips', `${clip}-frames`);
rmSync(frames, { recursive: true, force: true });
mkdirSync(frames, { recursive: true });

const PORT = 5050 + Math.floor(Math.random() * 40);
const BASE = `http://127.0.0.1:${PORT}`;
const backend = spawn(
  process.execPath,
  [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'tools/preview/vitest.config.ts'],
  { cwd: root, env: { ...process.env, PREVIEW_PORT: String(PORT) }, stdio: 'ignore' }
);
const dev = async (path) => (await fetch(`${BASE}/dev/${path}`)).json();
const visible = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.hidden && e.getClientRects().length > 0; })()`;

let browser;
let n = 0;
try {
  await until(async () => {
    try {
      return (await dev('ready')).ok;
    } catch {
      return false;
    }
  }, 'the preview backend', 60_000);
  await dev(`reset?seed=${encodeURIComponent(seed)}`);
  if (clip === 'fail') {
    // Yesterday: a few climbers, and one opted-in climber's high fall on the real course.
    await dev('botcrowd?n=3');
    console.log('fall', await dev('realfall?as=tumbler'));
    await dev('skip');
  } else {
    // A real day: test bots climb today's course first, so there are ghosts to race.
    console.log('bot crowd', await dev('botcrowd?n=5'));
  }

  browser = await launch();
  const tab = await browser.page({ width: 540, height: 960 });
  await tab.on('Page.addScriptToEvaluateOnNewDocument', { source: CLOCK });
  await tab.open(`${BASE}/game.html?as=filmer&film${clip === 'climb' ? '&bot' : ''}`);
  await until(() => tab.js(visible('#home')), 'home', 60_000);
  await until(() => tab.js(`typeof __film === 'function'`), 'film mode', 10_000);
  await sleep(800);

  // From here on, page time only moves when we say so.
  await tab.js('__clock.take()');
  const frame = async () => {
    // Timers and CSS animations move 1/30 s, then the game draws exactly one frame.
    await tab.js(`__clock.advance(${1000 / FPS}); __film(${1 / FPS})`);
    const { data } = await tab.on('Page.captureScreenshot', { format: 'jpeg', quality: 92 });
    writeFileSync(join(frames, `${String(n++).padStart(5, '0')}.jpg`), Buffer.from(data, 'base64'));
  };
  const hold = async (seconds) => {
    for (let i = 0; i < seconds * FPS; i++) await frame();
  };

  await hold(1.2); // the home card, a beat
  if (clip === 'fail') {
    await tab.js(`[...document.querySelectorAll('#home button')].find((b) => b.textContent === 'Watch').click()`);
    for (let i = 0; i < 30 * FPS && !(await tab.js(visible('#sheet'))); i++) await frame();
    await hold(2.5);
  } else {
    await tab.js(`[...document.querySelectorAll('#home button')].find((b) => b.textContent.startsWith('Climb')).click()`);
    // Flyover, countdown and the climb, until the summit card has risen.
    for (let i = 0; i < 150 * FPS; i++) {
      await frame();
      if (i % 30 === 0) {
        const phase = await tab.js('__ur.phase()');
        if (i % 300 === 0) console.log(`frame ${n} phase ${phase} y ${(await tab.js('__ur.body().y')).toFixed(1)}`);
        if (phase === 'done' && (await tab.js(visible('#sheet')))) break;
      }
    }
    await hold(3);
  }
  console.log(`${n} frames`);
} finally {
  await browser?.close();
  backend.kill();
}

const mp4 = join(root, 'tools/e2e/clips', `${clip}.mp4`);
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(frames, '%05d.jpg'), '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2', '-crf', '20', '-pix_fmt', 'yuv420p', '-vf', 'scale=1080:1920:flags=lanczos', mp4]);
console.log('wrote', mp4);
