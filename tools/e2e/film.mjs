// Filmstrip: the test bot climbs a real course in the built client while
// screenshots are taken at a fixed interval. For judging camera, animation
// and effects in motion, which single screenshots can't show.
//
//   npm run build && node tools/e2e/film.mjs [seed] [width]x[height] [everyMs]
//
// Frames land in tools/e2e/film/<size>/.
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch, sleep, until } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const seed = process.argv[2] ?? 'film';
const [w, h] = (process.argv[3] ?? '390x780').split('x').map(Number);
const every = Number(process.argv[4] ?? 900);
const out = join(root, 'tools/e2e/film', `${w}x${h}`);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const PORT = 4950 + Math.floor(Math.random() * 40);
const BASE = `http://127.0.0.1:${PORT}`;
const backend = spawn(
  process.execPath,
  [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'tools/preview/vitest.config.ts'],
  { cwd: root, env: { ...process.env, PREVIEW_PORT: String(PORT) }, stdio: 'ignore' }
);
const dev = async (path) => (await fetch(`${BASE}/dev/${path}`)).json();

let browser;
try {
  await until(async () => {
    try {
      return (await dev('ready')).ok;
    } catch {
      return false;
    }
  }, 'the preview backend', 60_000);
  await dev(`reset?seed=${encodeURIComponent(seed)}`);
  // Optional 5th argument: days to skip forward, to reach another weekday twist (Friday is night).
  for (let i = 0; i < Number(process.argv[5] ?? 0); i++) await dev('skip');
  browser = await launch();
  const tab = await browser.page({ width: w, height: h });
  await tab.size(w, h);
  await tab.open(`${BASE}/game.html?bot`);
  await until(() => tab.js(`!document.getElementById('home').hidden`), 'home', 45_000);
  await sleep(600);
  await tab.shot(join(out, '00-home.png'));
  console.log('twist:', await tab.text('.twist b'));
  await tab.click('Climb');
  let n = 1;
  const name = () => join(out, `${String(n++).padStart(2, '0')}.png`);
  // Flyover and countdown.
  for (let i = 0; i < 4; i++) {
    await sleep(every);
    await tab.shot(name());
  }
  await until(() => tab.js(`__ur.phase() === 'running' || __ur.phase() === 'done'`), 'the start', 30_000);
  const started = Date.now();
  while ((await tab.js('__ur.phase()')) === 'running' && Date.now() - started < 240_000) {
    await tab.shot(name());
    const b = await tab.js('(() => { const b = __ur.body(); return [b.tick, b.checkpoint, b.falls, b.hits].join(" ") })()');
    console.log(`frame ${n - 1}: tick cp falls hits = ${b}`);
    await sleep(every);
  }
  await sleep(1500);
  await tab.shot(join(out, '98-summit.png'));
  await until(() => tab.js(`!document.getElementById('sheet').hidden`), 'the finish card', 20_000).catch(() => {});
  await sleep(800);
  await tab.shot(join(out, '99-finish.png'));
  if (tab.problems.length) console.log(tab.problems.join('\n'));
  console.log(`${n} frames in ${out}`);
} finally {
  await browser?.close();
  backend.kill();
}
