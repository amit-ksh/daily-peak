import { randomUUID } from 'node:crypto';
import { reddit, redis } from '@devvit/web/server';
import type { Row } from '../../shared/api';
import { MODS } from '../../shared/course/generate';
import { PIECES } from '../../shared/course/pieces';
import { TICK_RATE } from '../../shared/sim/tuning';
import { loadDay, type Today } from './day';
import { KEEP_SECONDS, keys } from './keys';

const PENDING_POST_MS = 120_000;

const seconds = (ticks: number) => `${(ticks / TICK_RATE).toFixed(2)} s`;

/** Today's twist and finale, and yesterday's best time. No usernames in titles. */
export async function postTitle({ utcDay, firstDay }: Today): Promise<string> {
  const record = await loadDay(utcDay);
  const mod = record ? MODS[record.spec.mod].name : 'Classic';
  const votes = record?.finaleVotes ?? 0;
  const finale = record ? `${PIECES[record.spec.finale].name}${votes ? `, picked by ${votes} vote${votes === 1 ? '' : 's'}` : ''}` : 'a new finale';
  let title = `Daily Peak, day ${utcDay - firstDay + 1}: ${mod}, finale ${finale}.`;
  const raw = await redis.get(keys.summary(utcDay - 1));
  const summary = raw ? (JSON.parse(raw) as { podium: Row[]; finishers: number }) : null;
  const top = summary?.podium[0];
  if (top) title += ` Yesterday's best: ${seconds(top.value)}.`;
  return title;
}

const COMMENT = [
  'Post your time here, or a ghost code for others to race.',
  '',
  'Finishing today keeps your streak. Finishers pick tomorrow\'s finale inside the game; the pick stays sealed until 00:00 UTC.',
].join('\n');

export async function createPost(subredditName: string, title: string, utcDay: number | null) {
  const post = await reddit.submitCustomPost({
    subredditName,
    title,
    entry: 'default',
    ...(utcDay === null ? {} : { postData: { utcDay } }),
    textFallback: { text: `${title}\n\nOpen this post in the Reddit app or on reddit.com to climb.` },
  });
  try {
    const comment = await reddit.submitComment({ id: post.id, text: COMMENT });
    await comment.distinguish(true);
  } catch (error) {
    console.error('Pinned comment failed', error);
  }
  return post;
}

/** At most one post a day, however often the tick runs. */
export async function ensureDailyPost(subredditName: string, today: Today): Promise<void> {
  const key = keys.dailyPost(today.utcDay);
  const token = `pending:${randomUUID()}`;
  await redis.set(key, token, { nx: true, expiration: new Date(Date.now() + PENDING_POST_MS) });
  if ((await redis.get(key)) !== token) return;
  try {
    const post = await createPost(subredditName, await postTitle(today), today.utcDay);
    await redis.set(key, post.id, { expiration: new Date(Date.now() + KEEP_SECONDS * 1000) });
  } catch (error) {
    await redis.del(key);
    throw error;
  }
}
