import { randomInt } from 'node:crypto';
import { realtime, redis } from '@devvit/web/server';
import { dayChannel, type Community, type DayMessage, type DayState, type Failure, type Ghost, type LeaderboardResult, type Medals, type PastDay, type Row, type RunResult } from '../../shared/api';
import { buildCourse, type CourseSpec } from '../../shared/course/generate';
import type { PieceId } from '../../shared/course/pieces';
import { allowedLook, newlyEarned, owned, packLook, type Look } from '../../shared/looks';
import { decodeReplay, simulateRun } from '../../shared/sim/replay';
import { boardRows, rankOf, readCard } from './boards';
import { ensureToday, loadDay, tomorrowsOptions, type DayRecord } from './day';
import { failOfDay, offerFall } from './fails';
import { KEEP_SECONDS, REPLAY_SECONDS, keys } from './keys';
import { withLock } from './lock';
import {
  cardOf,
  extendStreak,
  liveStreak,
  readProfile,
  refreshAvatar,
  saveProfile,
  touchPlayer,
  type Visitor,
} from './players';
import { endOfDay } from './time';

const RATE_SECONDS = 3;
const MEDAL_CROWD = 20;
const SHARE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Medal times. Fixed fractions of par until enough people have climbed, then by the crowd. */
export async function medalsFor(utcDay: number, record: DayRecord): Promise<Medals> {
  const base = { gold: Math.round(record.par * 1.25), silver: Math.round(record.par * 1.7) };
  const n = await redis.zCard(keys.best(utcDay));
  if (n < MEDAL_CROWD) return base;
  const at = async (q: number) => (await redis.zRange(keys.best(utcDay), Math.floor(n * q), Math.floor(n * q), { by: 'rank' }))[0]?.score;
  const gold = Math.max(Math.round(record.par * 0.9), (await at(0.25)) ?? base.gold);
  const silver = Math.max(Math.round(gold * 1.15), (await at(0.65)) ?? base.silver);
  return { gold, silver };
}

const medalOf = (ticks: number, m: Medals): RunResult['medal'] =>
  ticks <= m.gold ? 'gold' : ticks <= m.silver ? 'silver' : 'bronze';

/** Height from the start pad to the summit floor, in whole metres. */
export function heightOf(record: DayRecord): number {
  if (record.height) return record.height;
  const w = buildCourse(record.spec).world;
  return Math.round(w.summit.c.y - w.summit.h.y - w.spawn.y);
}

export async function communityOf(utcDay: number): Promise<Community> {
  const [metres, climbs] = await redis.mGet([keys.metres(utcDay), keys.climbs(utcDay)]);
  return { metres: Number(metres ?? 0), climbs: Number(climbs ?? 0) };
}

/** Every verified, saved summit adds to the subreddit's total and is announced live. */
async function addClimb(utcDay: number, record: DayRecord, name: string, ticks: number): Promise<Community> {
  const metres = await redis.incrBy(keys.metres(utcDay), heightOf(record));
  const climbs = await redis.incrBy(keys.climbs(utcDay), 1);
  for (const key of [keys.metres(utcDay), keys.climbs(utcDay)]) await redis.expire(key, KEEP_SECONDS);
  const community = { metres, climbs };
  const msg: DayMessage = { type: 'climb', name, ticks, community };
  await realtime.send(dayChannel(utcDay), msg as never).catch((error: unknown) => console.error('Realtime send failed', error));
  return community;
}

async function today(now: number): Promise<{ utcDay: number; firstDay: number; record: DayRecord }> {
  const t = await ensureToday(now);
  const record = await loadDay(t.utcDay);
  if (!record) throw new Error(`Day ${t.utcDay} has no course`);
  return { ...t, record };
}

/** An earlier day's post: its own course (kept for RETENTION_DAYS) and its frozen podium. */
export async function getPastDay(day: unknown, now: number): Promise<{ past: PastDay | null }> {
  const utcDay = Number(day);
  const t = await today(now);
  if (!Number.isInteger(utcDay) || utcDay >= t.utcDay || utcDay < t.firstDay) return { past: null };
  const record = await loadDay(utcDay);
  if (!record) return { past: null };
  const raw = await redis.get(keys.summary(utcDay));
  // The summary is frozen when the day closes; until then, read the day's board directly.
  const summary = raw
    ? (JSON.parse(raw) as { podium: Row[]; finishers: number })
    : { podium: (await boardRows(keys.best(utcDay), keys.cards(utcDay), 0, 2, null)).rows, finishers: await redis.zCard(keys.best(utcDay)) };
  return { past: { utcDay, number: utcDay - t.firstDay + 1, spec: record.spec, finaleVotes: record.finaleVotes, podium: summary.podium, finishers: summary.finishers } };
}

export async function getState(visitor: Visitor, now: number): Promise<DayState> {
  const { utcDay, firstDay, record } = await today(now);
  const [medals, finishers, summaryRaw, community] = await Promise.all([
    medalsFor(utcDay, record),
    redis.zCard(keys.best(utcDay)),
    redis.get(keys.summary(utcDay - 1)),
    communityOf(utcDay),
  ]);
  const summary = summaryRaw ? (JSON.parse(summaryRaw) as { podium: Row[]; finishers: number }) : null;

  let player: DayState['player'] = {
    signedIn: false,
    name: null,
    look: allowedLook({}, { finishes: 0, golds: 0, bestStreak: 0 }),
    owned: owned({ finishes: 0, golds: 0, bestStreak: 0 }),
    streak: 0,
    bestStreak: 0,
    atRisk: false,
    freeze: false,
    best: null,
    rank: null,
    finishes: 0,
    golds: 0,
    flair: false,
    fails: false,
  };
  let vote: DayState['vote'] = null;
  if (visitor) {
    const p = await readProfile(visitor.id);
    if (p.finishes > 0) await refreshAvatar(visitor, p, now);
    const best = await redis.zScore(keys.best(utcDay), visitor.id);
    const streak = liveStreak(p, utcDay);
    player = {
      signedIn: true,
      name: visitor.name,
      look: p.look,
      owned: owned(p),
      streak,
      bestStreak: p.bestStreak,
      atRisk: streak > 0 && p.lastDay < utcDay,
      freeze: p.freeze,
      best: best ?? null,
      rank: best === undefined || best === null ? null : await rankOf(keys.best(utcDay), visitor.id),
      finishes: p.finishes,
      golds: p.golds,
      flair: p.flair !== '',
      fails: p.fails,
    };
    if (best !== undefined && best !== null) {
      const mine = await redis.hGet(keys.votes(utcDay), visitor.id);
      vote = { options: await tomorrowsOptions(utcDay), mine: (mine as PieceId | undefined) ?? null };
    }
  }

  return {
    utcDay,
    number: utcDay - firstDay + 1,
    spec: record.spec,
    endsAt: endOfDay(utcDay),
    now,
    medals,
    finishers,
    finaleVotes: record.finaleVotes,
    community,
    crowned: summary?.podium[0]?.name ?? null,
    player,
    vote,
    yesterday: summary && summary.finishers > 0 ? summary : null,
    fail: await failOfDay(utcDay),
  };
}

/** Rebuilds the course and replays the run. The client's own clock is never used. */
export function verify(spec: CourseSpec, replay: unknown): number | null {
  if (typeof replay !== 'string') return null;
  const inputs = decodeReplay(replay);
  if (!inputs) return null;
  const result = simulateRun(buildCourse(spec).world, inputs);
  return result.finished ? result.ticks : null;
}

async function rateLimited(user: string): Promise<boolean> {
  const key = keys.rate(user);
  await redis.set(key, '1', { nx: true, expiration: new Date(Date.now() + RATE_SECONDS * 1000) });
  const n = await redis.incrBy(key, 1);
  return n > 2;
}

export async function submitDaily(visitor: Visitor, replay: unknown, now: number): Promise<RunResult | Failure> {
  const { utcDay, record } = await today(now);
  const ticks = verify(record.spec, replay);
  if (ticks === null) return { error: 'bad-run' };
  const medals = await medalsFor(utcDay, record);
  const medal = medalOf(ticks, medals);
  const total = await redis.zCard(keys.best(utcDay));

  if (!visitor) {
    return { ticks, medal, best: ticks, newBest: true, rank: null, total, streak: 0, streakUp: false, freezeUsed: false, unlocked: [], vote: null, saved: false, community: await communityOf(utcDay) };
  }
  if (await rateLimited(visitor.id)) return { error: 'too-fast' };

  const outcome = await withLock(keys.userLock(visitor.id), 10, async () => {
    await touchPlayer(visitor, now);
    const p = await readProfile(visitor.id);
    const before = { finishes: p.finishes, golds: p.golds, bestStreak: p.bestStreak };
    const old = await redis.zScore(keys.best(utcDay), visitor.id);
    const firstToday = old === undefined || old === null;
    const newBest = firstToday || ticks < old;
    const { streakUp, freezeUsed } = extendStreak(p, utcDay);
    if (firstToday) {
      p.finishes += 1;
      if (medal === 'gold') p.golds += 1;
    } else if (medal === 'gold' && old > medals.gold) p.golds += 1;
    if (firstToday || medal === 'gold') await refreshAvatar(visitor, p, now);

    if (newBest) {
      await redis.zAdd(keys.best(utcDay), { member: visitor.id, score: ticks });
      await redis.hSet(keys.runs(utcDay), { [visitor.id]: replay as string });
      await redis.hSet(keys.cards(utcDay), { [visitor.id]: JSON.stringify(cardOf(visitor, p)) });
      await redis.expire(keys.best(utcDay), KEEP_SECONDS);
      await redis.expire(keys.cards(utcDay), KEEP_SECONDS);
      await redis.expire(keys.runs(utcDay), REPLAY_SECONDS);
    }
    await saveProfile(visitor.id, {
      streak: String(p.streak),
      bestStreak: String(p.bestStreak),
      lastDay: String(p.lastDay),
      freeze: p.freeze ? '1' : '0',
      finishes: String(p.finishes),
      golds: String(p.golds),
    });
    await redis.zAdd(keys.streaks, { member: visitor.id, score: p.streak });
    // Any verified climb can hold the day's best fall, not only a new best time.
    if (p.fails) await offerFall(utcDay, record, visitor.id, cardOf(visitor, p), replay as string);
    const community = await addClimb(utcDay, record, visitor.name, ticks);
    const best = newBest ? ticks : old!;
    const mine = await redis.hGet(keys.votes(utcDay), visitor.id);
    return {
      ticks,
      medal,
      best,
      newBest,
      rank: await rankOf(keys.best(utcDay), visitor.id),
      total: await redis.zCard(keys.best(utcDay)),
      streak: p.streak,
      streakUp,
      freezeUsed,
      unlocked: newlyEarned(before, p),
      vote: { options: await tomorrowsOptions(utcDay), mine: (mine as PieceId | undefined) ?? null },
      saved: true,
      community,
    } satisfies RunResult;
  });
  return outcome ?? { error: 'too-fast' };
}

async function ghostsFrom(utcDay: number, members: { member: string; score: number }[], labels: string[]): Promise<Ghost[]> {
  if (members.length === 0) return [];
  const ids = members.map((m) => m.member);
  const [runs, cards] = await Promise.all([redis.hMGet(keys.runs(utcDay), ids), redis.hMGet(keys.cards(utcDay), ids)]);
  const out: Ghost[] = [];
  members.forEach((m, i) => {
    const replay = runs[i];
    if (replay) out.push({ ...readCard(cards[i]), replay, ticks: m.score, label: labels[i] ?? '' });
  });
  return out;
}

/**
 * Ghosts to race. A first run gets a beatable crowd around the middle plus the
 * leader; a retry gets your own best, the few just ahead of you, and the leader.
 */
export async function getGhosts(visitor: Visitor, now: number): Promise<{ ghosts: Ghost[] }> {
  const { utcDay } = await today(now);
  const board = keys.best(utcDay);
  const n = await redis.zCard(board);
  if (n === 0) return { ghosts: [] };
  const rank = visitor ? await redis.zRank(board, visitor.id) : undefined;
  const picks = new Map<number, string>();
  if (rank === undefined || rank === null) {
    picks.set(0, 'Leader');
    for (let k = 0; k < 5; k++) picks.set(Math.min(n - 1, Math.floor(n * (0.3 + k * 0.12))), 'Today');
  } else {
    picks.set(rank, 'Your best');
    for (let k = 1; k <= 3; k++) if (rank - k >= 0) picks.set(rank - k, `#${rank - k + 1}`);
    picks.set(0, 'Leader');
  }
  const members: { member: string; score: number }[] = [];
  const labels: string[] = [];
  for (const [index, label] of [...picks.entries()].sort((a, b) => a[0] - b[0])) {
    const [row] = await redis.zRange(board, index, index, { by: 'rank' });
    if (!row || members.some((m) => m.member === row.member)) continue;
    members.push(row);
    labels.push(row.member === visitor?.id ? 'Your best' : label);
  }
  return { ghosts: (await ghostsFrom(utcDay, members, labels)).slice(0, 6) };
}

export async function getLeaderboard(visitor: Visitor, board: string, now: number): Promise<LeaderboardResult> {
  const { utcDay } = await today(now);
  if (board === 'streak') {
    const range = await redis.zRange(keys.streaks, 0, 79, { by: 'rank', reverse: true });
    const rows: Row[] = [];
    for (const r of range) {
      const p = await readProfile(r.member);
      const streak = liveStreak(p, utcDay);
      if (streak <= 0 || !p.name) {
        await redis.zRem(keys.streaks, [r.member]);
        continue;
      }
      rows.push({ name: p.name, look: p.look, snoo: p.snoo, rank: rows.length + 1, value: streak, me: r.member === visitor?.id });
      if (rows.length >= 50) break;
    }
    let mine = rows.find((r) => r.me) ?? null;
    if (!mine && visitor) {
      const p = await readProfile(visitor.id);
      const streak = liveStreak(p, utcDay);
      if (streak > 0) mine = { name: visitor.name, look: p.look, snoo: p.snoo, rank: 0, value: streak, me: true };
    }
    return { rows, mine, total: rows.length };
  }
  return boardRows(keys.best(utcDay), keys.cards(utcDay), 0, 49, visitor?.id ?? null);
}

/** One sealed vote per finisher for tomorrow's finale. */
export async function voteFinale(visitor: Visitor, piece: unknown, now: number): Promise<{ mine: PieceId } | Failure> {
  if (!visitor) return { error: 'login' };
  const { utcDay } = await today(now);
  const best = await redis.zScore(keys.best(utcDay), visitor.id);
  if (best === undefined || best === null) return { error: 'not-finished' };
  const options = await tomorrowsOptions(utcDay);
  if (typeof piece !== 'string' || !options.includes(piece as PieceId)) return { error: 'bad-request' };
  const added = await redis.hSetNX(keys.votes(utcDay), visitor.id, piece);
  await redis.expire(keys.votes(utcDay), 3 * 86_400);
  if (!added) return { error: 'voted' };
  return { mine: piece as PieceId };
}

export async function setLook(visitor: Visitor, want: Partial<Look>, now: number): Promise<{ look: Look } | Failure> {
  if (!visitor) return { error: 'login' };
  await touchPlayer(visitor, now);
  const p = await readProfile(visitor.id);
  const look = allowedLook(want, p);
  await saveProfile(visitor.id, { look: packLook(look) });
  return { look };
}

/** A short code anyone can type or open to race this player's best run of today. */
export async function shareGhost(visitor: Visitor, now: number): Promise<{ code: string } | Failure> {
  if (!visitor) return { error: 'login' };
  const { utcDay } = await today(now);
  const best = await redis.zScore(keys.best(utcDay), visitor.id);
  if (best === undefined || best === null) return { error: 'not-finished' };
  for (let attempt = 0; attempt < 5; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) code += SHARE_ALPHABET[randomInt(SHARE_ALPHABET.length)];
    const value = JSON.stringify({ day: utcDay, user: visitor.id, n: randomInt(1e9) });
    await redis.set(keys.share(code), value, { nx: true, expiration: new Date(now + REPLAY_SECONDS * 1000) });
    if ((await redis.get(keys.share(code))) === value) return { code };
  }
  return { error: 'failed' };
}

export async function ghostByCode(code: unknown, now: number): Promise<{ ghost: Ghost } | Failure> {
  if (typeof code !== 'string' || !/^[a-z0-9]{6}$/.test(code.toLowerCase())) return { error: 'bad-request' };
  const raw = await redis.get(keys.share(code.toLowerCase()));
  if (!raw) return { error: 'not-found' };
  const { day, user } = JSON.parse(raw) as { day: number; user: string };
  const { utcDay } = await today(now);
  if (day !== utcDay) return { error: 'old-course' };
  const score = await redis.zScore(keys.best(utcDay), user);
  if (score === undefined || score === null) return { error: 'not-found' };
  const [ghost] = await ghostsFrom(utcDay, [{ member: user, score }], ['Shared run']);
  return ghost ? { ghost } : { error: 'not-found' };
}
