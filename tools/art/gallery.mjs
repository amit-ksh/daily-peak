// Devpost gallery images: real screenshots on a card in the game's own style, 1500x1000 (3:2).
//
//   npm run e2e && node tools/e2e/extra-shots.mjs (with a preview running), then
//   node tools/art/gallery.mjs        → tools/art/gallery/*.png
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { launch, sleep } from '../e2e/browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(root, 'tools/art/gallery');
mkdirSync(out, { recursive: true });
const shot = (p) => pathToFileURL(join(root, p.endsWith('.jpg') ? 'tools/art/frames' : 'tools/e2e/shots', p)).href;
const font = pathToFileURL(join(root, 'public/fonts/fredoka-700.woff2')).href;

// Each card: a headline, one supporting line, and one to three screenshots.
const CARDS = [
  {
    file: '0-cover',
    kicker: 'A daily game for Reddit',
    title: 'Daily Peak',
    line: 'A new 3D climb in your subreddit every day. Race real runs, vote the finale, keep your streak.',
    wide: 'splash/splash-911x620.png',
  },
  {
    file: '1-daily-climb',
    title: 'A new climb every day',
    line: 'One 3D obstacle course for the whole subreddit, built from the date. Climb it as often as you like; your best time counts.',
    shots: ['home-390x780.png', 'run-ghosts-390.png'],
  },
  {
    file: '2-ghosts',
    title: 'Race real runs',
    line: "Ghosts are other players' actual climbs, replayed from their inputs, each wearing its owner's Reddit avatar.",
    // Frames from the recorded climb (tools/e2e/record.mjs climb), copied into tools/art/frames.
    frames: ['ghosts-a.jpg', 'ghosts-b.jpg'],
  },
  {
    file: '3-podium',
    title: 'The subreddit climbs together',
    line: 'A shared daily climb counter, a podium with Reddit avatars, and yesterday’s winner crowned on the home screen.',
    shots: ['board-today-390.png', 'home-crowned-390.png'],
  },
  {
    file: '4-vote',
    title: 'You pick tomorrow’s finale',
    line: 'Every finisher gets one sealed vote on the last obstacle of tomorrow’s course. The post credits the vote.',
    shots: ['finish-voted-390.png', 'finish-player-390.png'],
  },
  {
    file: '5-fail',
    title: 'Fail of the day',
    line: 'Opt in, and your most dramatic fall might be the one the whole subreddit watches tomorrow, in slow motion.',
    frames: ['fail-home.jpg', 'fail-drop.jpg'],
  },
  {
    file: '6-rooms',
    title: 'Rooms for friends',
    line: 'A three-word code puts up to 8 people on one course: a synced start with live checkpoints, or ghosts any time.',
    shots: ['room-host-390.png', 'room-result-390.png'],
  },
  {
    file: '7-feed',
    title: 'Opens straight from the feed',
    line: 'The feed card draws today’s course, the twist, the voted finale and the subreddit’s climb so far.',
    wide: 'splash/splash-911x620.png',
  },
];

const page = (card) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Fredoka'; src: url('${font}') format('woff2'); font-weight: 700; }
* { box-sizing: border-box; }
html, body { margin: 0; width: 1500px; height: 1000px; overflow: hidden; }
body { background: #a9dcf0; font-family: 'Fredoka', system-ui, sans-serif; color: #2a2238; display: grid; grid-template-columns: 520px 1fr; align-items: center; padding: 70px; gap: 50px; }
/* The same stepped climb as the feed card, along the bottom, as a quiet base. */
.ground { position: absolute; left: 0; right: 0; bottom: 0; height: 120px; }
.text { position: relative; z-index: 1; }
.kicker { font-size: 26px; letter-spacing: 0.08em; text-transform: uppercase; color: #5d526b; margin: 0 0 14px; }
h1 { font-size: 76px; line-height: 1.02; margin: 0 0 26px; }
p.line { font-size: 31px; line-height: 1.3; margin: 0; color: #2a2238; }
.shots { position: relative; z-index: 1; display: flex; gap: 34px; justify-content: center; align-items: center; height: 100%; }
.phone { border: 5px solid #2a2238; border-radius: 34px; overflow: hidden; box-shadow: 0 10px 0 #2a2238; background: #fff8ea; }
.phone img { display: block; height: 780px; width: auto; }
.shots.three .phone img { height: 640px; }
.wide { border: 5px solid #2a2238; border-radius: 24px; overflow: hidden; box-shadow: 0 10px 0 #2a2238; }
.wide img { display: block; width: 560px; height: auto; }
.stack { display: flex; flex-direction: column; gap: 30px; align-items: center; }
</style></head><body>
<svg class="ground" viewBox="0 0 1500 120" preserveAspectRatio="none" aria-hidden="true">
<path d="M0 120V96h220l40-20h200l40-22h240l40-18h260l40-14h420v98z" fill="#f4e6c8" stroke="#2a2238" stroke-width="5" stroke-linejoin="round"/></svg>
<div class="text"><p class="kicker">${card.kicker ?? 'Daily Peak'}</p><h1>${card.title}</h1><p class="line">${card.line}</p></div>
<div class="shots">${
  card.wide
    ? `<div class="wide"><img src="${shot(card.wide)}" style="width:820px"></div>`
    : card.frames
      ? card.frames.map((s) => `<div class="phone"><img src="${shot(s)}" style="height:660px"></div>`).join('')
      : card.shots.map((s) => `<div class="phone"><img src="${shot(s)}"></div>`).join('')
}</div>
</body></html>`;

const browser = await launch();
try {
  const tab = await browser.page({ width: 1500, height: 1000 });
  await tab.size(1500, 1000, false);
  for (const card of CARDS) {
    const html = join(out, `${card.file}.html`);
    writeFileSync(html, page(card));
    await tab.open(pathToFileURL(html).href);
    await sleep(700);
    await tab.shot(join(out, `${card.file}.png`));
    console.log('wrote', card.file);
  }
} finally {
  await browser.close();
}
