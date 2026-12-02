// The demo video: tour clips, narration and music, cut so each shot lasts as long as its line.
// Two versions from the same shots: the full feature tour, and a short cut under a minute.
//
//   node tools/e2e/tour.mjs && node tools/video/audio.mjs voice && node tools/video/audio.mjs loop
//   node tools/video/final.mjs     → tools/video/out/daily-peak-full.mp4, daily-peak-60s.mp4
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { launch, sleep } from '../e2e/browser.mjs';
import { LINES } from './script.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const work = join(root, 'tools/video/work-final');
const out = join(root, 'tools/video/out');
const clips = join(root, 'tools/e2e/clips');
const audio = join(root, 'tools/video/audio');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
mkdirSync(out, { recursive: true });
const W = 1080;
const H = 1920;
const FPS = 30;
const marks = JSON.parse(readFileSync(join(clips, 'tour.json'), 'utf8'));
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());
const ffmpeg = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-threads', '2', ...args], { stdio: 'inherit' });
const voice = Object.fromEntries(LINES.map((l) => [l.id, { file: join(audio, `vo-${l.id}.mp3`), text: l.text }]));
for (const v of Object.values(voice)) v.seconds = seconds(v.file);

let PAD = 0.9; // a breath after each line (longer in the full cut)
const LEAD = 0.25; // the line starts just after the cut

/**
 * One shot per narration line: which clip, where in it to start (seconds, from a tour mark),
 * the caption, and a minimum length when the picture needs longer than the line.
 */
const SHOTS = [
  { line: 'feed', clip: 'tour-feed', from: 0.2, caption: 'A new 3D climb in your subreddit, every day' },
  { line: 'flyover', clip: 'tour-climb', from: marks.climb.start + 0.4, caption: 'One course for everyone' },
  { line: 'ghosts', clip: 'tour-climb', from: marks.climb.go + 0.3, caption: 'Race the real runs of everyone before you' },
  { line: 'split', clip: 'tour-climb', from: 'continue', caption: 'Splits against your best at every checkpoint' },
  { line: 'finale', clip: 'tour-climb', from: marks.climb.finale - 0.4, caption: 'The subreddit voted for this finale' },
  { line: 'summit', clip: 'tour-climb', from: marks.climb.summit - 1.4, min: 4.6, caption: 'Every time is checked by replaying your moves' },
  { line: 'vote', clip: 'tour-climb', from: marks.climb.voted - 1.1, caption: "One sealed vote on tomorrow's finale" },
  { line: 'podium', clip: 'tour-climb', from: marks.climb.podium - 0.2, caption: 'A podium with Reddit avatars' },
  { line: 'home', clip: 'tour-climb', from: marks.climb.home, caption: "Yesterday's winner, crowned. The subreddit's climb, live." },
  { line: 'wardrobe', clip: 'tour-wardrobe', from: 0.5, caption: 'Streaks unlock hats and colours. Nothing is sold.' },
  { line: 'fail', clip: 'tour-fail', from: 0.4, until: marks.fail.card + 1.8, caption: 'Opt in to Fail of the day' },
  // The room code, then the end of the synced countdown: the long wait in between is cut.
  { line: 'rooms', clip: 'tour-rooms', pieces: [[marks.rooms.lobby - 0.3, 2.7], [marks.rooms.race - 1.6, 3.0]], caption: 'Rooms: race friends on one course' },
  { line: 'practice', clip: 'tour-practice', from: marks.practice.chip - 0.5, until: marks.practice.practice + 3.2, caption: 'Practise any part, unranked' },
  { line: 'end', clip: 'tour-feed', from: 1.5, min: 3.4, caption: 'Daily Peak<br>a new climb, every day', end: true },
];
// The full cut lets the picture breathe on the climb, the summit and the fall.
const FULL_MIN = { flyover: 4, ghosts: 10, finale: 5.5, summit: 6, home: 6.5, fail: 9.5, end: 4.5 };
const SHORT = new Set(['feed', 'ghosts', 'finale', 'summit', 'vote', 'podium', 'home', 'fail', 'rooms', 'end']);

const font = pathToFileURL(join(root, 'public/fonts/fredoka-700.woff2')).href;
const captionPage = (text, end) => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Fredoka'; src: url('${font}') format('woff2'); font-weight: 700; }
html, body { margin: 0; width: ${W}px; height: ${H}px; background: transparent; overflow: hidden; }
.box { position: absolute; left: 70px; right: 70px; top: ${end ? 560 : 430}px; padding: ${end ? 34 : 22}px 30px;
  background: #fff8ea; border: 6px solid #2a2238; border-radius: 30px; box-shadow: 0 10px 0 #2a2238;
  font: 700 ${end ? 80 : 48}px/1.15 'Fredoka', sans-serif; color: #2a2238; text-align: center; }
</style></head><body><div class="box">${text}</div></body></html>`;

// Captions, rendered once.
const browser = await launch();
try {
  const tab = await browser.page({ width: W, height: H });
  await tab.size(W, H, false);
  await tab.on('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const shot of SHOTS) {
    const html = join(work, `cap-${shot.line}.html`);
    writeFileSync(html, captionPage(shot.caption, shot.end));
    await tab.open(pathToFileURL(html).href);
    await sleep(350);
    await tab.shot(join(work, `cap-${shot.line}.png`));
  }
} finally {
  await browser.close();
}

function render(name, shots) {
  // Times: each shot lasts its line plus a breath, or longer when the picture needs it.
  let t = 0;
  let lastEnd = {};
  const plan = shots.map((s) => {
    const src = join(clips, `${s.clip}.mp4`);
    const lineLen = voice[s.line].seconds + LEAD + PAD;
    if (s.pieces) {
      // Several pieces of one clip under one line; the last piece stretches to fit the line.
      const pieces = s.pieces.map(([f, l]) => [Math.max(0, f), l]);
      const sum = pieces.reduce((a, [, l]) => a + l, 0);
      if (sum < lineLen) pieces[pieces.length - 1][1] += lineLen - sum;
      const length = pieces.reduce((a, [, l]) => a + l, 0);
      const p = { ...s, src, pieces, length, start: t };
      t += length;
      return p;
    }
    const from = s.from === 'continue' ? lastEnd[s.clip] : s.from;
    const length = Math.max(lineLen, s.min ?? 0, s.until ? s.until - from : 0);
    lastEnd[s.clip] = from + length;
    const p = { ...s, src, from: Math.max(0, from), length, start: t };
    t += length;
    return p;
  });
  const total = t;
  console.log(`${name}: ${plan.length} shots, ${total.toFixed(1)} s`);

  // Picture: every shot as its own clip with the caption; a short clip holds its last frame.
  const parts = plan.flatMap((p, i) =>
    (p.pieces ?? [[p.from, p.length]]).map(([from, length], k) => {
      const part = join(work, `${name}-${String(i).padStart(2, '0')}-${k}.mp4`);
      ffmpeg(['-ss', from.toFixed(3), '-i', p.src, '-i', join(work, `cap-${p.line}.png`), '-t', length.toFixed(3),
        '-filter_complex', `[0:v]scale=${W}:${H},setsar=1,fps=${FPS},tpad=stop_mode=clone:stop_duration=${length.toFixed(3)}[bg];[bg][1:v]overlay=0:0,format=yuv420p`,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', part]);
      return part;
    })
  );
  const list = join(work, `${name}-parts.txt`);
  writeFileSync(list, parts.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  const picture = join(work, `${name}-picture.mp4`);
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', picture]);

  // Sound: each line at its shot's start; the music loop repeated under it, dipping while she talks.
  const inputs = [];
  const filters = [];
  plan.forEach((p, i) => {
    inputs.push('-i', voice[p.line].file);
    const ms = Math.round((p.start + LEAD) * 1000);
    filters.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${ms}|${ms}[v${i}]`);
  });
  const vo = plan.map((_, i) => `[v${i}]`).join('');
  const m = plan.length;
  inputs.push('-stream_loop', '-1', '-i', join(audio, 'music-loop.mp3'));
  filters.push(`${vo}amix=inputs=${m}:normalize=0,apad=whole_dur=${total.toFixed(2)},atrim=0:${total.toFixed(2)},asplit=2[voice][key]`);
  filters.push(`[${m}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total.toFixed(2)},volume=-15dB,afade=t=in:d=1.2,afade=t=out:st=${(total - 2.5).toFixed(2)}:d=2.5[music]`);
  filters.push('[music][key]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=450[ducked]');
  filters.push('[voice][ducked]amix=inputs=2:normalize=0,loudnorm=I=-15:TP=-1.5:LRA=9[mix]');
  const sound = join(work, `${name}-sound.m4a`);
  ffmpeg([...inputs, '-filter_complex', filters.join(';'), '-map', '[mix]', '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', sound]);

  const final = join(out, `daily-peak-${name}.mp4`);
  ffmpeg(['-i', picture, '-i', sound, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'copy', '-shortest', '-movflags', '+faststart', final]);
  console.log('wrote', final, `${seconds(final).toFixed(1)} s`);
}

PAD = 1.5;
render('full', SHOTS.map((s) => ({ ...s, min: Math.max(s.min ?? 0, FULL_MIN[s.line] ?? 0) })));
PAD = 0.9;
render('60s', SHOTS.filter((s) => SHORT.has(s.line)));
