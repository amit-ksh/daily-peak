import { createHash, randomUUID } from 'node:crypto';
import { redis } from '@devvit/web/server';
import { buildCourse, daySpec, finaleOptions, planPieces, type CourseSpec } from '../../shared/course/generate';
import type { PieceId } from '../../shared/course/pieces';
import { hashSeed, rng } from '../../shared/sim/math';
import { boardRows } from './boards';
import { crownFlair } from './flair';
import { KEEP_SECONDS, keys } from './keys';
import { withLock } from './lock';
import { CLOSING_GRACE_MS, endOfDay, utcDayOf } from './time';

const MAX_CATCH_UP_DAYS = 21;

/** Writing this is what commits a new day. */
export type Today = { utcDay: number; firstDay: number };

export interface DayRecord {
  spec: CourseSpec;
  /** Votes behind today's finale; 0 means it was picked by the seed. */
  finaleVotes: number;
  /** Par in ticks, kept so medals need no rebuild. */
  par: number;
  /** Metres from the start pad to the summit floor. */
  height?: number;
}

export async function getSecret(): Promise<string> {
  const held = await redis.get(keys.secret);
  if (held) return held;
  await redis.set(keys.secret, randomUUID(), { nx: true });
  const secret = await redis.get(keys.secret);
  if (!secret) throw new Error('No installation secret');
  return secret;
}

/** Public seed for a day. It reveals nothing about the secret or other days. */
export const daySeed = (secret: string, utcDay: number): string =>
  createHash('sha256').update(`${secret}:day:${utcDay}`).digest('hex').slice(0, 20);

/** Finale pieces players can vote for today, to appear tomorrow. */
export async function tomorrowsOptions(utcDay: number): Promise<PieceId[]> {
  return finaleOptions(daySeed(await getSecret(), utcDay + 1));
}

export async function loadDay(utcDay: number): Promise<DayRecord | null> {
  const raw = await redis.get(keys.spec(utcDay));
  return raw ? (JSON.parse(raw) as DayRecord) : null;
}

/** The sealed votes from the day before decide the finale. Ties go by an order fixed by the seed. */
export function tallyFinale(seed: string, options: PieceId[], votes: string[]): { winner: PieceId | null; total: number } {
  const counts = new Map<PieceId, number>(options.map((o) => [o, 0]));
  let total = 0;
  for (const v of votes) {
    if (counts.has(v as PieceId)) {
      counts.set(v as PieceId, counts.get(v as PieceId)! + 1);
      total++;
    }
  }
  if (total === 0) return { winner: null, total: 0 };
  const r = rng(hashSeed(`${seed}:tie`));
  const order = [...options];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  let winner = order[0]!;
  for (const o of order) if (counts.get(o)! > counts.get(winner)!) winner = o;
  return { winner, total };
}

async function openDay(secret: string, utcDay: number): Promise<void> {
  const seed = daySeed(secret, utcDay);
  const votes = Object.values(await redis.hGetAll(keys.votes(utcDay - 1)));
  const { winner, total } = tallyFinale(seed, finaleOptions(seed), votes);
  // Yesterday's pieces are skipped where possible, so the course feels new every day.
  const yesterday = await loadDay(utcDay - 1);
  const spec = daySpec(seed, utcDay, winner, yesterday ? planPieces(yesterday.spec) : []);
  const world = buildCourse(spec).world;
  const height = Math.round(world.summit.c.y - world.summit.h.y - world.spawn.y);
  const record: DayRecord = { spec, finaleVotes: total, par: world.par, height };
  await redis.set(keys.spec(utcDay), JSON.stringify(record));
  await redis.expire(keys.spec(utcDay), KEEP_SECONDS);
}

/** Freezes yesterday's podium for the next post and the splash. Safe to repeat. */
async function closeDay(utcDay: number): Promise<void> {
  const finishers = await redis.zCard(keys.best(utcDay));
  const podium = finishers ? (await boardRows(keys.best(utcDay), keys.cards(utcDay), 0, 2, null)).rows : [];
  await redis.set(keys.summary(utcDay), JSON.stringify({ podium, finishers }), {
    expiration: new Date(Date.now() + KEEP_SECONDS * 1000),
  });
  // The day's top climber is crowned: it counts toward the crown hat and, if they opted in, their flair.
  const [top] = await redis.zRange(keys.best(utcDay), 0, 0, { by: 'rank' });
  if (top && (await redis.hSetNX(keys.summary(utcDay) + ':crowned', 'user', top.member))) {
    await redis.expire(keys.summary(utcDay) + ':crowned', KEEP_SECONDS);
    await redis.hIncrBy(keys.user(top.member), 'tops', 1);
    await crownFlair(top.member).catch((error: unknown) => console.error('Crown flair failed', error));
  }
}

async function readToday(): Promise<Today | undefined> {
  const raw = await redis.get(keys.today);
  return raw ? (JSON.parse(raw) as Today) : undefined;
}

function isCurrent(today: Today, now: number): boolean {
  return today.utcDay >= utcDayOf(now) || now < endOfDay(today.utcDay) + CLOSING_GRACE_MS;
}

/** Safe to call from every request and every tick. */
export async function ensureToday(now: number): Promise<Today> {
  const current = await readToday();
  if (current && isCurrent(current, now)) return current;

  const updated = await withLock(keys.dayLock, 35, async () => {
    const secret = await getSecret();
    let today = await readToday();
    if (today && isCurrent(today, now)) return today;

    const actual = utcDayOf(now);
    if (!today || actual - today.utcDay > MAX_CATCH_UP_DAYS) {
      if (today) await closeDay(today.utcDay);
      await openDay(secret, actual);
      const opened = { utcDay: actual, firstDay: today?.firstDay ?? actual };
      await redis.set(keys.today, JSON.stringify(opened));
      return opened;
    }
    while (!isCurrent(today, now)) {
      await closeDay(today.utcDay);
      await openDay(secret, today.utcDay + 1);
      today = { ...today, utcDay: today.utcDay + 1 };
      await redis.set(keys.today, JSON.stringify(today));
    }
    return today;
  });
  if (updated) return updated;

  for (let i = 0; i < 20; i++) {
    await new Promise((done) => setTimeout(done, 250));
    const today = await readToday();
    if (today && isCurrent(today, now)) return today;
  }
  throw new Error('The new day is still being prepared');
}
