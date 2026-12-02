// Draft demo video: recorded clips and screenshots, with captions in the game's style, cut to
// one vertical MP4 under a minute. Re-run after changing SEGMENTS; nothing is edited by hand.
//
//   node tools/e2e/record.mjs climb && node tools/e2e/record.mjs fail && npm run e2e
//   node tools/video/cut.mjs            → tools/video/out/daily-peak-demo.mp4
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { launch, sleep } from '../e2e/browser.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const work = join(root, 'tools/video/work');
const out = join(root, 'tools/video/out');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });
const clip = (name) => join(root, 'tools/e2e/clips', `${name}.mp4`);
const shot = (name) => join(root, 'tools/e2e/shots', name);
const W = 1080;
const H = 1920;
const FPS = 30;
const SKY = '0xa9dcf0';

/**
 * Each segment: a clip (with from/to seconds) or a still, its length, and one caption.
 * Captions sit at the top, clear of the game's own bottom card.
 */
const SEGMENTS = JSON.parse(process.env.SEGMENTS ?? 'null') ?? [
  { still: 'splash-390x512.png', seconds: 3, caption: 'A new 3D climb in your subreddit, every day' },
  { clip: 'climb', from: 1.4, to: 5.6, caption: 'One course for everyone, built from the date' },
  { clip: 'climb', from: 18, to: 28, caption: 'Race the real runs of everyone before you' },
  { clip: 'climb', from: 41.5, to: 47, caption: 'The subreddit voted for this finale' },
  { clip: 'climb', from: 46.5, to: 51.4, caption: 'Best time goes on the board' },
  { still: 'finish-voted-390.png', seconds: 3, caption: "Finishers pick tomorrow's finale" },
  { still: 'board-today-390.png', seconds: 3.5, caption: 'A podium with Reddit avatars' },
  { still: 'home-crowned-390.png', seconds: 3, caption: "Yesterday's fastest climber, crowned" },
  { clip: 'fail', from: 1.3, to: 0, caption: 'Fail of the day: opt in, get replayed' },
  { still: 'room-host-390.png', seconds: 3, caption: 'Rooms: race friends on one course' },
  { still: 'home-390x780.png', seconds: 2.5, caption: 'Daily Peak<br>a new course every day', end: true },
];

const font = pathToFileURL(join(root, 'public/fonts/fredoka-700.woff2')).href;
const captionPage = (text, end) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Fredoka'; src: url('${font}') format('woff2'); font-weight: 700; }
html, body { margin: 0; width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
.box { position: absolute; left: 60px; right: 60px; top: ${end ? 380 : 470}px; padding: 28px 34px;
  background: #fff8ea; border: 6px solid #2a2238; border-radius: 30px; box-shadow: 0 10px 0 #2a2238;
  font: 700 ${end ? 70 : 54}px/1.15 'Fredoka', sans-serif; color: #2a2238; text-align: center; }
</style></head><body><div class="box">${text}</div></body></html>`;

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
}
function duration(file) {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
}

// 1. Captions as transparent PNGs.
const browser = await launch();
try {
  const tab = await browser.page({ width: W, height: H });
  await tab.size(W, H, false);
  await tab.on('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [i, seg] of SEGMENTS.entries()) {
    const html = join(work, `cap-${i}.html`);
    writeFileSync(html, captionPage(seg.caption, seg.end));
    await tab.open(pathToFileURL(html).href);
    await sleep(400);
    await tab.shot(join(work, `cap-${i}.png`));
  }
} finally {
  await browser.close();
}

// 2. Each segment as its own 1080x1920 30 fps clip with the caption over it.
const parts = [];
for (const [i, seg] of SEGMENTS.entries()) {
  const part = join(work, `part-${String(i).padStart(2, '0')}.mp4`);
  const cap = join(work, `cap-${i}.png`);
  // Stills fit inside the frame, centred, with the game's sky colour around them.
  const fit = `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${SKY},setsar=1`;
  if (seg.still) {
    ffmpeg(['-loop', '1', '-t', String(seg.seconds), '-framerate', String(FPS), '-i', shot(seg.still), '-i', cap,
      '-filter_complex', `[0:v]${fit}[bg];[bg][1:v]overlay=0:0,format=yuv420p`, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2', '-crf', '20', part]);
  } else {
    const src = clip(seg.clip);
    const total = duration(src);
    const from = seg.from < 0 ? total + seg.from : seg.from;
    const to = seg.to <= 0 ? total + seg.to : seg.to;
    ffmpeg(['-ss', String(from), '-to', String(to), '-i', src, '-i', cap,
      '-filter_complex', `[0:v]scale=${W}:${H},setsar=1[bg];[bg][1:v]overlay=0:0,format=yuv420p`, '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2', '-crf', '20', part]);
  }
  parts.push(part);
}

// 3. Join, with a silent audio track so every platform accepts the file.
const list = join(work, 'parts.txt');
writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
const final = join(out, 'daily-peak-demo.mp4');
ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest',
  '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2', '-crf', '20', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', final]);
console.log('wrote', final, `${duration(final).toFixed(1)} s`);
