// Local preview and E2E backend: the built client against the real Hono routes, each request
// in its own Devvit context. Devvit's in-memory test backend stands in for Reddit.
// Never uploaded or imported by the app.
//
//   npm run build && npm run preview     then open http://127.0.0.1:4174/game.html
//
// Page:    ?as=name, ?as=guest, ?post=<utcDay> opens as that day's post
// Control: /dev/reset?seed=x  /dev/skip  /dev/short[?with=piece,...]  /dev/crowd?n=5  /dev/botcrowd?n=5  /dev/fall?as=name  /dev/realfall?as=name  /dev/votes?n=5  /dev/messages?code=x
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { Context, runWithContext } from '@devvit/server';
import { createDevvitTest } from '@devvit/test/server/vitest';
import { realtime, reddit, redis } from '@devvit/web/server';
import { vi } from 'vitest';
import { buildCourse, daySpec, type CourseSpec } from '../../src/shared/course/generate';
import type { PieceId } from '../../src/shared/course/pieces';
import { botStep } from '../../src/shared/sim/bot';
import { encodeReplay, MAX_TICKS, worstFall } from '../../src/shared/sim/replay';
import { NO_INPUT, spawnBody, step, type Input } from '../../src/shared/sim/step';
import { daySeed, ensureToday, loadDay, tomorrowsOptions } from '../../src/server/core/day';
import { setFails } from '../../src/server/core/fails';
import { submitDaily, voteFinale } from '../../src/server/core/game';
import { keys } from '../../src/server/core/keys';
import { api } from '../../src/server/routes/api';

const test = createDevvitTest();
const CLIENT = resolve('dist/client');
const PORT = Number(process.env.PREVIEW_PORT ?? 4174);
const DAY = 86_400_000;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

test('preview server', { timeout: 0 }, async ({ headers }) => {
  const realNow = Date.now.bind(Date);
  let offset = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);

  const flair = new Map<string, string>();
  const sent: { channel: string; msg: unknown }[] = [];
  vi.spyOn(realtime, 'send').mockImplementation(async (channel, msg) => {
    sent.push({ channel, msg });
  });
  // Stand-in avatars (a plain bust, not Reddit art), so the image path is exercised locally.
  // Some names have none, like Reddit accounts without an avatar, to show the Wob fallback.
  vi.spyOn(reddit, 'getSnoovatarUrl').mockImplementation(async (name: string) =>
    /^(wren|tansy|guest)/.test(name) ? undefined : `/dev/avatar.svg?u=${encodeURIComponent(name)}`
  );
  vi.spyOn(reddit, 'getCurrentSubreddit').mockResolvedValue({
    getUserFlair: async ({ usernames }: { usernames: string[] }) => ({
      users: usernames.flatMap((user) => (flair.has(user) ? [{ user, flairText: flair.get(user) }] : [])),
    }),
  } as never);
  vi.spyOn(reddit, 'setUserFlair').mockImplementation(async ({ username, text }) => {
    flair.set(username, text ?? '');
  });
  vi.spyOn(reddit, 'removeUserFlair').mockImplementation(async (_subreddit, username) => {
    flair.delete(username);
  });

  async function reset(seed: string): Promise<void> {
    offset += 100 * DAY;
    flair.clear();
    sent.length = 0;
    for (const { member } of await redis.zRange(keys.players, 0, -1, { by: 'rank' })) await redis.del(keys.user(member));
    await redis.del(keys.players, keys.today, keys.streaks);
    await redis.set(keys.secret, seed);
    await ensureToday(Date.now());
  }

  /** Today's course becomes the start pad and the summit, so a test can finish by holding forward. */
  async function short(pieces: string[]): Promise<void> {
    const { utcDay } = await ensureToday(Date.now());
    const record = (await loadDay(utcDay))!;
    const spec: CourseSpec = { ...record.spec, pieces: pieces as CourseSpec['pieces'] };
    await redis.set(keys.spec(utcDay), JSON.stringify({ ...record, spec, par: buildCourse(spec).world.par }));
  }

  async function crowd(n: number): Promise<void> {
    const names = ['hollis', 'pondweed', 'oatcake', 'wren', 'mapmaker', 'quillon', 'tansy', 'brook'];
    for (let i = 0; i < n; i++) {
      const name = `${names[i % names.length]}_${i}`;
      const inputs = [
        ...Array.from({ length: 20 + i * 25 }, () => ({ dir: 0, mag: 0, jump: false, dive: false })),
        ...Array.from({ length: 700 }, (_, k) => ({ dir: 64 + ((k >> 4) % 3) - 1, mag: 7, jump: k % 70 < 10, dive: false })),
      ];
      await submitDaily({ id: `t2_${name}`, name }, encodeReplay(inputs), Date.now());
    }
  }

  /** An opted-in player walks off the start pad, respawns, then summits. Needs /dev/short first. */
  async function plantFall(name: string): Promise<void> {
    const { utcDay } = await ensureToday(Date.now());
    const who = { id: `t2_${name}`, name };
    await setFails(who, true, utcDay, Date.now());
    const side = { dir: 0, mag: 7, jump: false, dive: false };
    const idle = { dir: 0, mag: 0, jump: false, dive: false };
    const go = { dir: 64, mag: 7, jump: false, dive: false };
    const inputs = [...Array.from({ length: 120 }, () => side), ...Array.from({ length: 120 }, () => idle), ...Array.from({ length: 700 }, () => go)];
    await submitDaily(who, encodeReplay(inputs), Date.now());
  }

  /** An opted-in bot climbs today's real course; of many tries, the run with the highest fall is kept. */
  async function plantRealFall(name: string): Promise<object> {
    const { utcDay } = await ensureToday(Date.now());
    const world = buildCourse((await loadDay(utcDay))!.spec).world;
    let best: { inputs: Input[]; score: number; height: number; piece: string | null } | null = null;
    for (let wait = 0; wait < 400; wait += 9) {
      const b = spawnBody(world);
      const state = { k: 0, wasRespawn: false };
      const inputs: Input[] = [];
      for (let t = 0; t < wait; t++) {
        inputs.push(NO_INPUT);
        step(world, b, NO_INPUT);
      }
      while (b.summitAt < 0 && b.tick < MAX_TICKS) {
        const input = botStep(world, b, state);
        inputs.push(input);
        step(world, b, input);
      }
      if (b.summitAt < 0) continue;
      const fall = worstFall(world, inputs);
      if (fall && (!best || fall.score > best.score)) best = { inputs, score: fall.score, height: fall.height, piece: fall.piece };
    }
    if (!best) return { ok: false };
    const who = { id: `t2_${name}`, name };
    await setFails(who, true, utcDay, Date.now());
    await submitDaily(who, encodeReplay(best.inputs), Date.now());
    return { ok: true, height: best.height, piece: best.piece };
  }

  /** How many of a few bot starts finish tomorrow's course, given the finale it will get. */
  async function peekTomorrow(finale: string): Promise<object> {
    const { utcDay } = await ensureToday(Date.now());
    const secret = (await redis.get(keys.secret))!;
    const world = buildCourse(daySpec(daySeed(secret, utcDay + 1), utcDay + 1, finale as PieceId)).world;
    let finished = 0;
    for (let i = 0; i < 4; i++) {
      const b = spawnBody(world);
      const state = { k: 0, wasRespawn: false };
      for (let t = 0; t < 15 + i * 37; t++) step(world, b, NO_INPUT);
      while (b.summitAt < 0 && b.tick < MAX_TICKS) step(world, b, botStep(world, b, state));
      if (b.summitAt > 0) finished++;
    }
    return { finished };
  }

  /** The bot crowd votes on tomorrow's finale: most for the first option, one for the second. */
  async function crowdVotes(n: number): Promise<object> {
    const { utcDay } = await ensureToday(Date.now());
    const options = await tomorrowsOptions(utcDay);
    const names = ['hollis', 'pondweed', 'oatcake', 'wren', 'mapmaker', 'quillon', 'tansy', 'brook'];
    let cast = 0;
    for (let i = 0; i < n; i++) {
      const name = `${names[i % names.length]}_${i}`;
      const r = await voteFinale({ id: `t2_${name}`, name }, options[i === 1 ? 1 : 0], Date.now());
      if (!('error' in r)) cast++;
    }
    return { cast, winner: options[0] };
  }

  /** Test bots climb today's real course, each starting a little later, so ghosts and boards look like a real day. */
  async function botCrowd(n: number): Promise<number> {
    const { utcDay } = await ensureToday(Date.now());
    const world = buildCourse((await loadDay(utcDay))!.spec).world;
    const names = ['hollis', 'pondweed', 'oatcake', 'wren', 'mapmaker', 'quillon', 'tansy', 'brook'];
    let saved = 0;
    for (let i = 0; i < n; i++) {
      const b = spawnBody(world);
      const state = { k: 0, wasRespawn: false };
      const inputs: Input[] = [];
      for (let t = 0; t < 15 + i * 37; t++) {
        inputs.push(NO_INPUT);
        step(world, b, NO_INPUT);
      }
      while (b.summitAt < 0 && b.tick < MAX_TICKS) {
        const input = botStep(world, b, state);
        inputs.push(input);
        step(world, b, input);
      }
      if (b.summitAt < 0) continue;
      const name = `${names[i % names.length]}_${i}`;
      const result = await submitDaily({ id: `t2_${name}`, name }, encodeReplay(inputs), Date.now());
      if (!('error' in result)) saved++;
    }
    return saved;
  }

  async function callApi(incoming: IncomingMessage, url: URL, response: ServerResponse): Promise<void> {
    const page = incoming.headers.referer ? new URL(incoming.headers.referer) : url;
    const user = url.searchParams.get('as') ?? page.searchParams.get('as') ?? 'tester';
    const meta: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined || key === 'devvit-user' || key === 'devvit-user-name') continue;
      meta[key] = value;
    }
    if (user !== 'guest') {
      meta['devvit-user'] = `t2_${user}`;
      meta['devvit-user-name'] = user;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of incoming) chunks.push(chunk as Buffer);
    const method = incoming.method ?? 'GET';
    const result = await runWithContext(Context(meta), async () =>
      api.request(url.pathname.slice('/api'.length) + url.search, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(method === 'GET' ? {} : { body: Buffer.concat(chunks).toString() }),
      })
    );
    response.writeHead(result.status, { 'content-type': 'application/json' });
    response.end(await result.text());
  }

  async function control(url: URL): Promise<object | null> {
    const param = (name: string, fallback: string) => url.searchParams.get(name) ?? fallback;
    switch (url.pathname) {
      case '/dev/reset':
        await reset(param('seed', 'preview'));
        return { ok: true };
      case '/dev/skip':
        offset += DAY;
        await ensureToday(Date.now());
        return { ok: true };
      case '/dev/short':
        // ?with=conveyor adds pieces, so the course has checkpoints.
        await short(url.searchParams.get('with')?.split(',').filter(Boolean) ?? []);
        return { ok: true };
      case '/dev/crowd':
        await crowd(Number(param('n', '5')));
        return { ok: true };
      case '/dev/botcrowd':
        return { saved: await botCrowd(Number(param('n', '5'))) };
      case '/dev/peek':
        return await peekTomorrow(param('finale', ''));
      case '/dev/votes':
        return await crowdVotes(Number(param('n', '5')));
      case '/dev/realfall':
        return await plantRealFall(param('as', 'tumbler'));
      case '/dev/fall':
        await plantFall(param('as', 'tumbler'));
        return { ok: true };
      case '/dev/messages':
        return { sent: sent.filter((s) => s.channel.includes(param('code', '').replace(/-/g, '_'))) };
      case '/dev/ready':
        return { ok: true };
    }
    return null;
  }

  async function respond(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(incoming.url ?? '/', `http://127.0.0.1:${PORT}`);
    if (url.pathname.startsWith('/api/')) return callApi(incoming, url, response);
    if (url.pathname === '/dev/avatar.svg') {
      const name = url.searchParams.get('u') ?? '';
      let hue = 0;
      for (const ch of name) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
      response.writeHead(200, { 'content-type': 'image/svg+xml' });
      response.end(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 55% 78%)"/>` +
          `<circle cx="32" cy="25" r="12" fill="hsl(${(hue + 180) % 360} 35% 40%)"/><path d="M10 64q4-22 22-22t22 22z" fill="hsl(${(hue + 180) % 360} 35% 40%)"/></svg>`
      );
      return;
    }
    if (url.pathname.startsWith('/dev/')) {
      const result = await control(url);
      response.writeHead(result ? 200 : 404, { 'content-type': 'application/json' });
      response.end(JSON.stringify(result ?? {}));
      return;
    }
    const path = resolve(CLIENT, `.${url.pathname === '/' ? '/game.html' : url.pathname}`);
    if (!path.startsWith(CLIENT + sep)) {
      response.writeHead(404).end();
      return;
    }
    let file: Buffer | string = await readFile(path);
    if (extname(path) === '.html') {
      const user = url.searchParams.get('as') ?? 'tester';
      const day = url.searchParams.get('post');
      const context = {
        appSlug: 'daily-peak',
        postId: 't3_preview',
        subredditName: 'preview',
        userId: user === 'guest' ? undefined : `t2_${user}`,
        username: user === 'guest' ? undefined : user,
        postData: day === null ? undefined : { utcDay: Number(day) },
      };
      const bootstrap = `<script>globalThis.devvit=${JSON.stringify({ context }).replace(/</g, '\\u003c')}</script>`;
      file = file.toString().replace('<head>', `<head>${bootstrap}`);
    }
    response.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    response.end(file);
  }

  const server = createServer((incoming, response) => {
    respond(incoming, response).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') console.error(error);
      if (!response.headersSent) response.writeHead(error.code === 'ENOENT' ? 404 : 500);
      response.end();
    });
  });
  // Loopback only.
  server.listen(PORT, '127.0.0.1', () => console.log(`PREVIEW READY http://127.0.0.1:${PORT}/game.html`));
  await new Promise(() => undefined);
});
