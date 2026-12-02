import { Hono, type Context } from 'hono';
import { context } from '@devvit/web/server';
import type { ErrorCode, Failure } from '../../shared/api';
import type { Look } from '../../shared/looks';
import { ensureToday } from '../core/day';
import { setFails } from '../core/fails';
import { refreshFlair, setFlair } from '../core/flair';
import { getGhosts, getLeaderboard, getPastDay, getState, ghostByCode, setLook, shareGhost, submitDaily, voteFinale } from '../core/game';
import type { Visitor } from '../core/players';
import { createRoom, getRoom, joinRoom, roomGhosts, roomProgress, startRoom, submitRoomRun } from '../core/rooms';

const visitor = (): Visitor =>
  context.userId && context.username ? { id: context.userId, name: context.username } : null;

const STATUS: Record<ErrorCode, 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500> = {
  login: 401,
  'bad-request': 400,
  'bad-run': 422,
  'old-course': 409,
  'too-fast': 429,
  'not-found': 404,
  'not-host': 403,
  'room-full': 409,
  'not-finished': 409,
  voted: 409,
  'flair-in-use': 409,
  failed: 500,
};

function answer<T extends object>(c: Context, result: T | Failure) {
  if ('error' in result) return c.json(result, STATUS[result.error]);
  return c.json(result);
}

async function body(c: Context): Promise<Record<string, unknown>> {
  const value: unknown = await c.req.json().catch(() => null);
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export const api = new Hono();

api.onError((error, c) => {
  console.error(`${c.req.method} ${c.req.path}`, error);
  return c.json({ error: 'failed' } satisfies Failure, 500);
});

api.get('/state', async (c) => c.json(await getState(visitor(), Date.now())));

api.get('/past', async (c) => c.json(await getPastDay(c.req.query('day'), Date.now())));

api.post('/run', async (c) => {
  const b = await body(c);
  const now = Date.now();
  const player = visitor();
  if (typeof b.room === 'string') return answer(c, await submitRoomRun(player, b.room, b.round, b.replay, now));
  const result = await submitDaily(player, b.replay, now);
  if (!('error' in result) && result.saved) {
    const { utcDay } = await ensureToday(now);
    await refreshFlair(player, context.subredditName, utcDay).catch((error: unknown) => console.error('Flair update failed', error));
  }
  return answer(c, result);
});

api.get('/ghosts', async (c) => {
  const room = c.req.query('room');
  if (room) return answer(c, await roomGhosts(visitor(), room));
  return c.json(await getGhosts(visitor(), Date.now()));
});

api.get('/leaderboard', async (c) => c.json(await getLeaderboard(visitor(), c.req.query('board') ?? 'today', Date.now())));

api.post('/vote', async (c) => answer(c, await voteFinale(visitor(), (await body(c)).piece, Date.now())));

api.post('/look', async (c) => answer(c, await setLook(visitor(), (await body(c)) as Partial<Look>, Date.now())));

api.post('/share', async (c) => answer(c, await shareGhost(visitor(), Date.now())));
api.get('/ghost', async (c) => answer(c, await ghostByCode(c.req.query('code'), Date.now())));

api.post('/room', async (c) => answer(c, await createRoom(visitor(), (await body(c)).fresh === true, Date.now())));
api.post('/room/join', async (c) => answer(c, await joinRoom(visitor(), (await body(c)).code, Date.now())));
api.get('/room', async (c) => answer(c, await getRoom(visitor(), c.req.query('code'), Date.now())));
api.post('/room/start', async (c) => {
  const b = await body(c);
  return answer(c, await startRoom(visitor(), b.code, b.fresh === true, Date.now()));
});
api.post('/room/progress', async (c) => {
  const b = await body(c);
  return answer(c, await roomProgress(visitor(), b.code, b.checkpoint, b.of));
});

api.post('/flair', async (c) => answer(c, await setFlair(visitor(), context.subredditName, (await body(c)).on === true, Date.now())));

api.post('/fails', async (c) => {
  const now = Date.now();
  const { utcDay } = await ensureToday(now);
  return answer(c, await setFails(visitor(), (await body(c)).on, utcDay, now));
});
