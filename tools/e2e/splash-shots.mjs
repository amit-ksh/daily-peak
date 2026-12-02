// Feed card screenshots at the sizes Reddit gives inline posts, on a day with a few real climbs.
//
//   npm run build && node tools/e2e/splash-shots.mjs     → tools/e2e/shots/splash/
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch, sleep, until } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(root, 'tools/e2e/shots/splash');
mkdirSync(out, { recursive: true });
const PORT = 5150 + Math.floor(Math.random() * 40);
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
  await dev(`reset?seed=${process.argv[2] ?? 'splash'}`);
  if (process.argv[3] !== 'empty') await dev('botcrowd?n=3');
  browser = await launch();
  for (const [w, h] of [
    [911, 620],
    [390, 512],
    [700, 320],
    [320, 320],
    [1280, 720],
  ]) {
    const tab = await browser.page({ width: w, height: h, touch: false });
    await tab.open(`${BASE}/splash.html?as=viewer`);
    await until(() => tab.js(`document.querySelectorAll('#climb path').length > 5`), 'the climb', 30_000);
    await sleep(500);
    await tab.shot(join(out, `splash-${w}x${h}.png`));
    const problems = tab.problems.filter((p) => !p.includes('favicon'));
    if (problems.length) console.log(w, h, problems);
    await tab.close();
  }
  console.log('done');
} finally {
  await browser?.close();
  backend.kill();
}
