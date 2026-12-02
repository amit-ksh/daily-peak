// Fail of the day: the most dramatic fall among players who opted in, replayed the next day.
import { redis } from '@devvit/web/server';
import type { Card, FailOfDay, Failure } from '../../shared/api';
import { buildCourse } from '../../shared/course/generate';
import { decodeReplay, worstFall, type Fall } from '../../shared/sim/replay';
import { loadDay, type DayRecord } from './day';
import { REPLAY_SECONDS, keys } from './keys';
import { saveProfile, touchPlayer, type Visitor } from './players';

interface Stored {
  user: string;
  score: number;
  card: Card;
  replay: string;
  fall: Fall;
}

function read(raw: string | undefined | null): Stored | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Stored;
  } catch {
    return null;
  }
}

/** Called with every verified run of an opted-in player. Keeps the day's worst fall. */
export async function offerFall(utcDay: number, record: DayRecord, user: string, card: Card, replay: string): Promise<void> {
  const inputs = decodeReplay(replay);
  if (!inputs) return;
  const fall = worstFall(buildCourse(record.spec).world, inputs);
  if (!fall) return;
  const current = read(await redis.get(keys.fail(utcDay)));
  if (current && current.score >= fall.score) return;
  const value: Stored = { user, score: fall.score, card, replay, fall };
  await redis.set(keys.fail(utcDay), JSON.stringify(value), { expiration: new Date(Date.now() + REPLAY_SECONDS * 1000) });
}

/** Yesterday's pick, with its course, for the home screen. */
export async function failOfDay(utcDay: number): Promise<FailOfDay | null> {
  const stored = read(await redis.get(keys.fail(utcDay - 1)));
  if (!stored) return null;
  const record = await loadDay(utcDay - 1);
  if (!record) return null;
  const { fall } = stored;
  return {
    ...stored.card,
    replay: stored.replay,
    spec: record.spec,
    from: fall.from,
    tick: fall.tick,
    height: fall.height,
    knocked: fall.knocked,
    piece: fall.piece,
  };
}

/** Removes a player's stored falls (kept up to three days), after an opt-out or account removal. */
export async function dropFalls(user: string, utcDay: number): Promise<void> {
  for (const day of [utcDay, utcDay - 1, utcDay - 2, utcDay - 3]) {
    if (read(await redis.get(keys.fail(day)))?.user === user) await redis.del(keys.fail(day));
  }
}

export async function setFails(visitor: Visitor, on: unknown, utcDay: number, now: number): Promise<{ fails: boolean } | Failure> {
  if (!visitor) return { error: 'login' };
  if (typeof on !== 'boolean') return { error: 'bad-request' };
  await touchPlayer(visitor, now);
  await saveProfile(visitor.id, { fails: on ? '1' : '0' });
  if (!on) await dropFalls(visitor.id, utcDay);
  return { fails: on };
}
