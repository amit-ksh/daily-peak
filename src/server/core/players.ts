import { reddit, redis } from '@devvit/web/server';
import type { Card } from '../../shared/api';
import { packLook, readLook, type Look, type Progress } from '../../shared/looks';
import { KEEP_SECONDS, keys } from './keys';

export const ACCOUNT_CHECK_MS = 7 * 86_400_000;
const AVATAR_REFRESH_MS = 86_400_000;

export type Visitor = { id: string; name: string } | null;

export interface Profile extends Progress {
  name: string;
  look: Look;
  snoo: string | null;
  snooAt: number;
  streak: number;
  /** Last UTC day the daily course was finished. */
  lastDay: number;
  freeze: boolean;
  flair: string;
  /** Opted in to Fail of the day. Off unless they turn it on. */
  fails: boolean;
}

export async function readProfile(user: string): Promise<Profile> {
  const raw = await redis.hGetAll(keys.user(user));
  return {
    name: raw.name ?? '',
    look: readLook(raw.look),
    snoo: raw.snoo ? raw.snoo : null,
    snooAt: Number(raw.snooAt ?? 0),
    streak: Number(raw.streak ?? 0),
    bestStreak: Number(raw.bestStreak ?? 0),
    lastDay: Number(raw.lastDay ?? -10),
    freeze: raw.freeze === '1',
    finishes: Number(raw.finishes ?? 0),
    golds: Number(raw.golds ?? 0),
    tops: Number(raw.tops ?? 0),
    flair: raw.flair ?? '',
    fails: raw.fails === '1',
  };
}

export async function saveProfile(user: string, fields: Record<string, string>): Promise<void> {
  await redis.hSet(keys.user(user), fields);
  await redis.expire(keys.user(user), KEEP_SECONDS);
}

/** Call whenever anything is stored about a player, so the account sweep can find them. */
export async function touchPlayer(visitor: NonNullable<Visitor>, now: number): Promise<void> {
  await saveProfile(visitor.id, { seen: String(now), name: visitor.name });
  const checking = await redis.zScore(keys.players, visitor.id);
  if (checking === undefined || checking === null) {
    await redis.zAdd(keys.players, { member: visitor.id, score: now + ACCOUNT_CHECK_MS });
  }
}

/** The streak as it stands today: it lapses after a missed day unless a freeze can cover it. */
export function liveStreak(p: Pick<Profile, 'streak' | 'lastDay' | 'freeze'>, utcDay: number): number {
  if (p.lastDay >= utcDay - 1) return p.streak;
  if (p.lastDay === utcDay - 2 && p.freeze) return p.streak;
  return 0;
}

/** Applies a first finish of `utcDay`. Returns what changed. */
export function extendStreak(p: Profile, utcDay: number): { streakUp: boolean; freezeUsed: boolean } {
  if (p.lastDay === utcDay) return { streakUp: false, freezeUsed: false };
  let freezeUsed = false;
  if (p.lastDay === utcDay - 1) p.streak += 1;
  else if (p.lastDay === utcDay - 2 && p.freeze) {
    p.streak += 1;
    p.freeze = false;
    freezeUsed = true;
  } else p.streak = 1;
  p.lastDay = utcDay;
  p.bestStreak = Math.max(p.bestStreak, p.streak);
  // A freeze is earned every 7 days of streak; at most one is held.
  if (p.streak % 7 === 0) p.freeze = true;
  return { streakUp: true, freezeUsed };
}

/** Reddit avatar, refreshed at most once a day. Never fatal. */
export async function refreshAvatar(visitor: NonNullable<Visitor>, p: Profile, now: number): Promise<string | null> {
  if (now - p.snooAt < AVATAR_REFRESH_MS) return p.snoo;
  let snoo: string | null;
  try {
    snoo = (await reddit.getSnoovatarUrl(visitor.name)) ?? null;
  } catch (error) {
    console.error('Avatar lookup failed', error);
    snoo = p.snoo;
  }
  await saveProfile(visitor.id, { snoo: snoo ?? '', snooAt: String(now) });
  p.snoo = snoo;
  p.snooAt = now;
  return snoo;
}

export const cardOf = (visitor: NonNullable<Visitor>, p: Profile): Card => ({ name: visitor.name, look: p.look, snoo: p.snoo });

export const lookField = (look: Look): Record<string, string> => ({ look: packLook(look) });
