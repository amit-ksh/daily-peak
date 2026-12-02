// Devvit Web has no account-deletion trigger, so accounts are checked in small batches.
import { randomUUID } from 'node:crypto';
import { reddit, redis } from '@devvit/web/server';
import { dropFalls } from './fails';
import { RETENTION_DAYS, keys } from './keys';
import { ACCOUNT_CHECK_MS } from './players';

const BATCH = 20;
const SECOND_LOOK_MS = 86_400_000;

export async function sweepAccounts(utcDay: number, now: number): Promise<void> {
  const due = await redis.zRange(keys.players, 0, now, { by: 'score', limit: { offset: 0, count: BATCH } });
  for (const { member } of due) {
    const profile = await redis.hGetAll(keys.user(member));
    if (Object.keys(profile).length === 0) {
      await redis.zRem(keys.players, [member]);
      continue;
    }
    let exists: boolean;
    try {
      exists = Boolean(await reddit.getUserById(member as `t2_${string}`));
    } catch (error) {
      console.error('Account check failed', error);
      await redis.zAdd(keys.players, { member, score: now + SECOND_LOOK_MS });
      continue;
    }
    if (exists) {
      if (profile.missing) await redis.hDel(keys.user(member), ['missing']);
      await redis.zAdd(keys.players, { member, score: now + ACCOUNT_CHECK_MS });
    } else if (profile.missing) {
      await forgetPlayer(member, utcDay);
    } else {
      await redis.hSet(keys.user(member), { missing: '1' });
      await redis.zAdd(keys.players, { member, score: now + SECOND_LOOK_MS });
    }
  }
}

/** Removes a player's name, runs and look everywhere. Finale tallies keep the vote, unnamed. */
export async function forgetPlayer(user: string, utcDay: number): Promise<void> {
  for (let day = utcDay - RETENTION_DAYS; day <= utcDay; day++) {
    await redis.zRem(keys.best(day), [user]);
    await redis.hDel(keys.runs(day), [user]);
    await redis.hDel(keys.cards(day), [user]);
    const vote = await redis.hGet(keys.votes(day), user);
    if (vote) {
      await redis.hSet(keys.votes(day), { [`removed:${randomUUID()}`]: vote });
      await redis.hDel(keys.votes(day), [user]);
    }
  }
  await dropFalls(user, utcDay);
  await redis.zRem(keys.streaks, [user]);
  await redis.del(keys.user(user));
  await redis.zRem(keys.players, [user]);
}
