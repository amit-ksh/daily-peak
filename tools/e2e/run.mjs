// End-to-end suite: the built client, the real routes, a real browser.
//
//   npm run e2e            (screenshots land in tools/e2e/shots)
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { launch, sleep, until } from './browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const shots = join(root, 'tools/e2e/shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const PORT = 4800 + Math.floor(Math.random() * 150);
const BASE = `http://127.0.0.1:${PORT}`;
const backend = spawn(
  process.execPath,
  [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', 'tools/preview/vitest.config.ts'],
  { cwd: root, env: { ...process.env, PREVIEW_PORT: String(PORT) }, stdio: ['ignore', 'ignore', 'pipe'] }
);
let backendErrors = '';
backend.stderr.on('data', (data) => (backendErrors += data));

const dev = async (path) => (await fetch(`${BASE}/dev/${path}`)).json();
const api = async (path, as = 'tester') => (await fetch(`${BASE}/api/${path}${path.includes('?') ? '&' : '?'}as=${as}`)).json();

function assert(value, message) {
  if (!value) throw new Error(message);
}

const hold = (code) => `dispatchEvent(new KeyboardEvent('keydown', { code: '${code}' }))`;
const free = (code) => `dispatchEvent(new KeyboardEvent('keyup', { code: '${code}' }))`;
const visible = (sel) => `(() => { const e = document.querySelector('${sel}'); return !!e && !e.hidden && e.getClientRects().length > 0; })()`;

async function game(browser, query = '', size = [390, 780]) {
  const tab = await browser.page({ width: size[0], height: size[1] });
  await tab.size(size[0], size[1]);
  await tab.open(`${BASE}/game.html${query}`);
  await until(() => tab.js(visible('#home')), 'the home panel', 45_000);
  await sleep(400);
  return tab;
}

async function climbShort(tab) {
  await tab.click('Climb');
  await until(() => tab.js(`__ur.phase() === 'running'`), 'the countdown', 20_000);
  await tab.js(hold('KeyW'));
  await until(() => tab.js(`__ur.phase() === 'done'`), 'the summit', 15_000);
  await tab.js(free('KeyW'));
  await until(() => tab.js(visible('#sheet')), 'the finish card', 10_000);
  await sleep(500);
}

const results = [];
async function step(name, fn) {
  const started = Date.now();
  await fn();
  results.push(`ok  ${name} (${Date.now() - started} ms)`);
  console.log(`ok  ${name}`);
}

let browser;
const problems = [];
try {
  await until(async () => {
    try {
      return (await dev('ready')).ok;
    } catch {
      return false;
    }
  }, 'the preview backend', 60_000);
  browser = await launch();

  await step('home on a real course at three sizes, with no console errors', async () => {
    await dev('reset?seed=e2e-home');
    for (const [w, hgt] of [
      [390, 780],
      [1280, 720],
      [740, 360],
      [320, 568],
    ]) {
      const tab = await game(browser, '', [w, hgt]);
      await tab.shot(join(shots, `home-${w}x${hgt}.png`));
      problems.push(...tab.problems);
      await tab.close();
    }
  });

  await step('feed card draws the climb', async () => {
    for (const [w, hgt] of [
      [390, 512],
      [700, 320],
      [320, 320],
    ]) {
      const tab = await browser.page({ width: w, height: hgt });
      await tab.size(w, hgt);
      await tab.open(`${BASE}/splash.html`);
      await until(() => tab.js(`document.querySelector('#climb path') !== null`), 'the climb', 8000);
      await tab.shot(join(shots, `splash-${w}x${hgt}.png`));
      problems.push(...tab.problems);
      await tab.close();
    }
  });

  await step('pieces render on a real course (checkpoint starts)', async () => {
    await dev('reset?seed=e2e-pieces');
    for (const at of [0, 2, 4, 6]) {
      const tab = await game(browser, `?at=${at}`, [1280, 720]);
      await tab.click('Climb');
      await until(() => tab.js(`__ur.phase() === 'running'`), 'the countdown', 20_000);
      await tab.js(hold('KeyW'));
      await sleep(1300);
      await tab.js(free('KeyW'));
      await tab.shot(join(shots, `piece-at${at}.png`));
      problems.push(...tab.problems);
      await tab.close();
    }
  });

  await step('a guest climbs, sees the time, and is asked to log in', async () => {
    await dev('reset?seed=e2e-guest');
    await dev('short');
    const tab = await game(browser, '?as=guest');
    await climbShort(tab);
    const text = await tab.text('#sheet');
    assert(/Guest run/.test(text), `guest finish says it is not saved: ${text}`);
    assert(/Log in/.test(text), 'guest finish offers login');
    await tab.shot(join(shots, 'finish-guest-390.png'));
    const state = await api('state', 'guest');
    assert(state.finishers === 0, 'guest run not on the board');
    problems.push(...tab.problems);
    await tab.close();
  });

  await step('a player climbs, is ranked, starts a streak, and votes on the finale', async () => {
    await dev('reset?seed=e2e-player');
    await dev('short');
    await dev('crowd?n=4');
    const tab = await game(browser, '?as=finch');
    await tab.shot(join(shots, 'home-with-crowd-390.png'));
    await climbShort(tab);
    const text = await tab.text('#sheet');
    assert(/1 day streak/.test(text), `streak shown: ${text}`);
    assert(/of 5 today/.test(text), `rank shown: ${text}`);
    assert(/Pick tomorrow/.test(text), 'vote offered');
    await tab.shot(join(shots, 'finish-player-390.png'));
    const before = await api('state', 'finch');
    const option = before.vote.options[1];
    const names = { hammers: 'Hammer walk', doubleSweeper: 'Double sweeper', tiles: 'Falling tiles', fanBridge: 'Fan bridge', lift: 'Lift shaft' };
    await tab.click(names[option]);
    await tab.waitText('#sheet', /you picked/);
    await tab.shot(join(shots, 'finish-voted-390.png'));
    const after = await api('state', 'finch');
    assert(after.vote.mine === option, 'vote stored');
    assert(after.player.best > 0 && after.player.streak === 1, 'best and streak stored');
    problems.push(...tab.problems);

    await tab.click('Top of the day');
    await tab.waitText('#sheet', /finch/);
    await tab.shot(join(shots, 'board-today-390.png'));
    await tab.click('Streaks');
    await tab.waitText('#sheet', /1 day/);
    await tab.shot(join(shots, 'board-streak-390.png'));
    await tab.close();
  });

  await step('ghosts race along on the next climb', async () => {
    const tab = await game(browser, '?as=newcomer');
    await tab.click('Climb');
    await until(() => tab.js(`__ur.phase() === 'running'`), 'the countdown', 20_000);
    const tags = await tab.js(`document.querySelectorAll('#labels .tag').length`);
    assert(tags >= 3, `ghost tags shown: ${tags}`);
    await tab.js(hold('KeyW'));
    await sleep(500);
    await tab.shot(join(shots, 'run-ghosts-390.png'));
    await tab.js(free('KeyW'));
    problems.push(...tab.problems);
    await tab.close();
  });

  await step('a ghost code is shown, and pasting the comment races that run', async () => {
    const tab = await game(browser, '?as=finch');
    await climbShort(tab);
    await tab.click('Share my ghost');
    await tab.waitText('#sheet', /Race my ghost/).catch(async (e) => {
      await tab.shot(join(shots, 'share-ghost-FAILED.png'));
      console.log('sheet:', await tab.text('#sheet'), '| note:', await tab.text('#note'), '| problems:', tab.problems);
      throw e;
    });
    const code = (await tab.text('#sheet .code')).trim();
    assert(/^[a-z0-9]{6}$/.test(code), `ghost code shown: ${code}`);
    const line = (await tab.text('#sheet .unlock')).trim();
    assert(line.includes(code), `share line has the code: ${line}`);
    await tab.shot(join(shots, 'share-ghost-390.png'));
    problems.push(...tab.problems);
    await tab.close();

    const other = await game(browser, '?as=wren');
    await other.click('Race a ghost code');
    await other.waitText('#sheet', /Saw a ghost code/);
    await other.js(`document.querySelector('#sheet .code-input').value = ${JSON.stringify(`nice climb! ${line}`)}`);
    await other.shot(join(shots, 'ghost-code-entry-390.png'));
    await other.click('Race this ghost');
    await until(() => other.js(`__ur.phase() === 'countdown' || __ur.phase() === 'running'`), 'the ghost race', 20_000);
    const tags = await other.js(`[...document.querySelectorAll('#labels .tag')].map((t) => t.textContent).join('|')`);
    assert(/finch/.test(tags), `finch's ghost races along: ${tags}`);
    problems.push(...other.problems);
    await other.close();

    const wrong = await game(browser, '?as=wren');
    await wrong.click('Race a ghost code');
    await wrong.js(`document.querySelector('#sheet .code-input').value = 'zzzzzz'`);
    await wrong.click('Race this ghost');
    await wrong.waitText('#note', /No ghost with that code/);
    problems.push(...wrong.problems);
    await wrong.close();
  });

  await step('wardrobe shows locks and saves a look', async () => {
    const tab = await game(browser, '?as=finch');
    await tab.click('Wardrobe');
    await tab.waitText('#sheet', /Colour/);
    await sleep(400); // let the sheet finish rising, so the tap lands where the button ends up
    await tab.click('Beanie');
    await sleep(500);
    await tab.shot(join(shots, 'wardrobe-390.png'));
    const state = await api('state', 'finch');
    assert(state.player.look.hat === 'beanie', 'hat saved');
    await tab.click('Party hat');
    await tab.waitText('#sheet', /3 day streak/);
    problems.push(...tab.problems);
    await tab.close();
    const wide = await game(browser, '?as=finch', [1280, 720]);
    await wide.click('Wardrobe');
    await sleep(600);
    await wide.shot(join(shots, 'wardrobe-1280.png'));
    await wide.close();
  });

  await step('two players share a room and start a synced race', async () => {
    await dev('reset?seed=e2e-room');
    await dev('short');
    const host = await game(browser, '?as=hosty');
    await host.click('Rooms');
    await host.click("Today's course");
    await host.waitText('#sheet', /Climbers/);
    const code = (await host.text('.code')).trim();
    assert(/^[a-z]+-[a-z]+-[a-z]+$/.test(code), `room code: ${code}`);
    const guest = await game(browser, '?as=pal');
    await guest.click('Rooms');
    await guest.js(`document.querySelector('.code-input').value = ${JSON.stringify(code)}`);
    await guest.click('Join room');
    await guest.waitText('#sheet', /pal/);
    await host.shot(join(shots, 'room-host-390.png'));
    // The guest tab opened last and is in front; a background tab runs few frames, so its countdown crawls.
    await host.on('Page.bringToFront');
    await host.click('Start a race');
    await until(() => host.js(`__ur.mode() === 'room'`), 'host race', 20_000);
    const msgs = await dev(`messages?code=${code}`);
    assert(msgs.sent.some((m) => m.msg.type === 'start'), 'start sent over realtime');
    assert(msgs.sent.some((m) => m.msg.type === 'lobby'), 'lobby sent over realtime');
    await until(() => host.js(`__ur.phase() === 'running'`), 'host countdown', 20_000).catch(async (e) => {
      throw new Error(`${e.message}: phase ${await host.js('__ur.phase()')}, mode ${await host.js('__ur.mode()')}, callout "${await host.text('#callout')}", sheet ${await host.js("!document.getElementById('sheet').hidden")}`);
    });
    await host.js(hold('KeyW'));
    await until(() => host.js(`__ur.phase() === 'done'`), 'host summit', 15_000);
    await host.js(free('KeyW'));
    await host.waitText('#sheet', /in the room/, 10_000);
    await host.shot(join(shots, 'room-result-390.png'));
    const after = await dev(`messages?code=${code}`);
    assert(after.sent.some((m) => m.msg.type === 'result'), 'result sent over realtime');
    problems.push(...host.problems, ...guest.problems);
    await host.close();
    await guest.close();
  });

  await step('night climb and other weekday twists render', async () => {
    await dev('reset?seed=e2e-night');
    for (let i = 0; i < 7; i++) {
      const state = await api('state');
      if (state.spec.mod === 'night') break;
      await dev('skip');
    }
    const state = await api('state');
    assert(state.spec.mod === 'night', 'reached a night day');
    const tab = await game(browser, '?at=1', [1280, 720]);
    await tab.click('Climb');
    await until(() => tab.js(`__ur.phase() === 'running'`), 'the countdown', 20_000);
    await sleep(600);
    await tab.shot(join(shots, 'night-1280.png'));
    problems.push(...tab.problems);
    await tab.close();
  });

  await step('first climb opens with a skippable flyover, and the restart button works', async () => {
    await dev('reset?seed=e2e-fly');
    const tab = await game(browser, '?as=flyer', [390, 780]);
    await tab.click('Climb');
    await until(() => tab.js(`__ur.phase() === 'flyover'`), 'the flyover', 8000);
    await sleep(1500);
    await tab.shot(join(shots, 'flyover-390.png'));
    await tab.js(hold('KeyW'));
    await until(() => tab.js(`__ur.phase() === 'countdown' || __ur.phase() === 'running'`), 'skip', 5000);
    await tab.js(free('KeyW'));
    await until(() => tab.js(`__ur.phase() === 'running'`), 'running', 10_000);
    await sleep(800);
    await tab.click('Restart');
    await until(() => tab.js(`__ur.phase() === 'countdown'`), 'a fresh countdown without a second flyover', 5000);
    problems.push(...tab.problems);
    await tab.close();
  });

  await step('practice from a checkpoint is unranked and repeats the same part', async () => {
    await dev('reset?seed=e2e-practice');
    await dev('short?with=conveyor');
    const tab = await game(browser, '?as=driller');
    await tab.click('Climb');
    await until(() => tab.js(`__ur.phase() === 'running'`), 'the countdown', 20_000);
    // Forward with steady hops clears the belt's bumps.
    await tab.js(hold('KeyW'));
    const hop = setInterval(() => void tab.js(`${hold('Space')}; setTimeout(() => ${free('Space')}, 250)`).catch(() => {}), 700);
    await until(() => tab.js(`__ur.body().checkpoint >= 0`), 'the first checkpoint', 20_000);
    assert(await tab.js(visible('#practise')), 'Practise button offered after a checkpoint');
    await until(() => tab.js(`__ur.phase() === 'done'`), 'the summit', 25_000);
    clearInterval(hop);
    await tab.js(free('KeyW'));
    await until(() => tab.js(visible('#sheet')), 'the finish card', 10_000);
    await sleep(500);
    await tab.shot(join(shots, 'finish-practice-390.png'));
    const chips = await tab.js(`document.querySelectorAll('#sheet .cps button').length`);
    assert(chips >= 1, `practice chips: ${chips}`);
    const before = (await api('state', 'driller')).player.finishes;
    await tab.js(`document.querySelector('#sheet .cps button').click()`);
    await until(() => tab.js(`__ur.phase() === 'running'`), 'practice countdown', 20_000);
    assert(/not ranked/.test(await tab.text('#hud-sub')), 'practice label in the HUD');
    assert(await tab.js(`document.querySelectorAll('#labels .tag').length === 0`), 'no ghosts in practice');
    await tab.js(hold('KeyW'));
    await until(() => tab.js(`__ur.phase() === 'done'`), 'practice summit', 20_000);
    await tab.js(free('KeyW'));
    await tab.waitText('#sheet', /Practice from checkpoint 1/, 10_000);
    await tab.shot(join(shots, 'practice-done-390.png'));
    assert((await api('state', 'driller')).player.finishes === before, 'practice not submitted');
    await tab.click('Same part again');
    await until(() => tab.js(`__ur.phase() === 'running'`), 'same part again', 20_000);
    assert(/checkpoint 1/.test(await tab.text('#hud-sub')), 'still practising the same part');
    problems.push(...tab.problems);
    await tab.close();
  });

  await step('the subreddit climb counter and the crown show on home', async () => {
    await dev('reset?seed=e2e-crown');
    await dev('short');
    await dev('crowd?n=3');
    const tab = await game(browser, '?as=finch');
    await tab.waitText('#home', /The subreddit has climbed \d+ m today in 3 climbs/);
    await tab.close();
    await dev('skip');
    const next = await game(browser, '?as=finch');
    await next.waitText('#home', /Crowned: hollis_0/);
    await next.shot(join(shots, 'home-crowned-390.png'));
    const state = await api('state');
    assert(state.crowned === 'hollis_0', 'crowned in state');
    problems.push(...next.problems);
    await next.close();
  });

  await step('fail of the day: opt in, replay the next day, then the card', async () => {
    await dev('reset?seed=e2e-fail');
    await dev('short');
    await dev('crowd?n=2');
    await dev('fall?as=tumbler');
    await dev('skip');
    const tab = await game(browser, '?as=finch');
    await tab.waitText('#home', /Fail of the day: tumbler walked off the start pad/);
    await tab.shot(join(shots, 'home-fail-390.png'));
    await tab.click('Watch');
    await until(() => tab.js(`__ur.mode() === 'watch'`), 'watch mode', 10_000);
    await sleep(1600);
    await tab.shot(join(shots, 'fail-watch-390.png'));
    await tab.waitText('#sheet', /Watch again/, 20_000);
    await sleep(500);
    await tab.shot(join(shots, 'fail-card-390.png'));
    await tab.click('Home');
    await until(() => tab.js(`__ur.mode() === 'home'`), 'back home', 10_000);
    problems.push(...tab.problems);
    await tab.close();
  });

  await step("an earlier day's post opens that day's own course, unranked, with today one tap away", async () => {
    await dev('reset?seed=e2e-past');
    const first = await api('state', 'otter');
    await dev('skip');
    const second = await api('state', 'otter');
    assert(second.utcDay === first.utcDay + 1, 'the day moved on');
    const shared = first.spec.pieces.slice(0, -1).filter((p) => second.spec.pieces.includes(p));
    assert(new Set(shared).size <= 4, `day 2 mostly new pieces: ${first.spec.pieces} → ${second.spec.pieces}`);
    // Day 2 gets three climbers, then closes.
    await dev('short');
    await dev('crowd?n=3');
    await dev('skip');

    const tab = await game(browser, `?as=otter&post=${second.utcDay}`);
    const home = await tab.text('#home');
    assert(/Day 2 · closed/.test(home), `old post shows its day: ${home}`);
    assert(/3 climbers reached the summit on day 2/.test(home), `day 2 result shown: ${home}`);
    assert(/Top climber:/.test(home), `day 2 top climber shown: ${home}`);
    assert(/Climb day 2 for fun/.test(home) && /Climb today's course \(day 3\)/.test(home), `both choices offered: ${home}`);
    await tab.shot(join(shots, 'past-day-home-390.png'));
    await tab.click('Climb day 2 for fun');
    await until(() => tab.js(`__ur.phase() === 'countdown' || __ur.phase() === 'running'`), 'the past climb', 20_000);
    assert(/closed, not ranked/.test(await tab.text('#hud-sub')), 'the run says it is not ranked');
    await tab.js(`document.getElementById('quit').click()`);
    await tab.waitText('#home', /Day 2 · closed/);
    await tab.click("Climb today's course");
    await tab.waitText('#home', /Day 3/);
    assert(/Day 2's course/.test(await tab.text('#home')), 'a way back to the post day');
    problems.push(...tab.problems);
    await tab.close();

    const card = await browser.page({ width: 600, height: 400 });
    await card.size(600, 400);
    await card.open(`${BASE}/splash.html?as=otter&post=${second.utcDay}`);
    await card.waitText('#day', /Day 2 · closed/);
    assert(/3 climbers reached the summit\. Today's climb is day 3/.test(await card.text('#crowd-text')), 'feed card points to today');
    await card.shot(join(shots, 'past-day-card-600.png'));
    problems.push(...card.problems);
    await card.close();
  });

  await step('help sheet and error state', async () => {
    const tab = await game(browser, '?as=finch', [320, 568]);
    await tab.click('How to play');
    await tab.waitText('#sheet', /Controls/);
    await tab.shot(join(shots, 'help-320.png'));
    problems.push(...tab.problems);
    await tab.close();
    const broken = await browser.page({ width: 390, height: 780, block: ['*/api/state*'] });
    await broken.size(390, 780);
    await broken.open(`${BASE}/game.html`);
    await until(() => broken.js(`/Could not reach/.test(document.body.textContent)`), 'the error state', 10_000);
    await broken.shot(join(shots, 'error-390.png'));
    await broken.close();
  });
} finally {
  await browser?.close();
  backend.kill();
}

const real = problems.filter((p) => !/Failed to load resource|net::ERR_BLOCKED/.test(p));
if (real.length) {
  console.log('Console problems:\n' + [...new Set(real)].join('\n'));
  process.exitCode = 1;
}
if (backendErrors.includes('Error')) console.log('Backend stderr:\n' + backendErrors.slice(0, 3000));
console.log(results.join('\n'));
