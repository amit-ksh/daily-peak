// Extra screenshots against a running preview (npm run preview): the screens the suite does not frame.
//
//   node tools/e2e/extra-shots.mjs      (lands in tools/e2e/shots/extra)
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch, sleep, until } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(root, 'tools/e2e/shots/extra');
mkdirSync(out, { recursive: true });
const BASE = process.env.BASE ?? 'http://127.0.0.1:4174';
const dev = async (path) => (await fetch(`${BASE}/dev/${path}`)).json();
const visible = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.hidden && e.getClientRects().length > 0; })()`;
const hold = (code) => `dispatchEvent(new KeyboardEvent('keydown', { code: '${code}' }))`;
const free = (code) => `dispatchEvent(new KeyboardEvent('keyup', { code: '${code}' }))`;

const browser = await launch();
async function game(query, size) {
  const tab = await browser.page({ width: size[0], height: size[1] });
  await tab.size(size[0], size[1]);
  await tab.open(`${BASE}/game.html${query}`);
  await until(() => tab.js(visible('#home')), 'home', 45_000);
  await sleep(500);
  return tab;
}

try {
  await dev('reset?seed=extra-shots');
  await dev('short');
  await dev('crowd?n=4');
  await dev('fall?as=tumbler');
  await dev('skip');

  for (const size of [[740, 360], [320, 568], [1280, 720]]) {
    const tab = await game('?as=finch', size);
    await tab.shot(join(out, `home-fail-${size[0]}x${size[1]}.png`));
    await tab.close();
  }

  // Finish card, scrolled to the bottom: vote, Fail of the day opt-in, practice picker.
  await dev('short');
  const tab = await game('?as=opter', [390, 780]);
  await tab.click('Climb');
  await until(() => tab.js(`__ur.phase() === 'running'`), 'countdown', 20_000);
  await tab.js(hold('KeyW'));
  await until(() => tab.js(`__ur.phase() === 'done'`), 'summit', 15_000);
  await tab.js(free('KeyW'));
  await until(() => tab.js(visible('#sheet')), 'finish', 10_000);
  await sleep(1200);
  await tab.js(`document.getElementById('sheet').scrollTop = 99999`);
  await sleep(300);
  await tab.shot(join(out, 'finish-bottom-390.png'));
  await tab.js(`document.getElementById('fails-opt').click()`);
  await sleep(800);
  await tab.shot(join(out, 'finish-optin-on-390.png'));
  await tab.close();

  const ward = await game('?as=opter', [390, 780]);
  await ward.click('Wardrobe');
  await sleep(700);
  await ward.js(`document.getElementById('sheet').scrollTop = 99999`);
  await sleep(300);
  await ward.shot(join(out, 'wardrobe-bottom-390.png'));
  await ward.close();

  // The HUD at 320 wide once a checkpoint is reached, with the Practise chip.
  await dev('short?with=conveyor');
  const hud = await game('?as=hudder', [320, 568]);
  await hud.click('Climb');
  await until(() => hud.js(`__ur.phase() === 'running'`), 'countdown', 20_000);
  await hud.js(hold('KeyW'));
  const hop = setInterval(() => void hud.js(`${hold('Space')}; setTimeout(() => ${free('Space')}, 250)`).catch(() => {}), 700);
  await until(() => hud.js(`__ur.body().checkpoint >= 0`), 'checkpoint', 20_000);
  clearInterval(hop);
  await hud.js(free('KeyW'));
  await sleep(300);
  await hud.shot(join(out, 'hud-practise-320.png'));
  await hud.close();
  console.log('done');
} finally {
  await browser.close();
}
