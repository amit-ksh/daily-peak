import { Hono } from 'hono';
import { context, reddit } from '@devvit/web/server';
import type { TriggerResponse, UiResponse } from '@devvit/web/shared';
import { ensureToday } from '../core/day';
import { createPost, ensureDailyPost } from '../core/post';
import { sweepAccounts } from '../core/privacy';

export const internal = new Hono();

async function isModerator(): Promise<boolean> {
  const { username, subredditName } = context;
  if (!username) return false;
  const found = await reddit.getModerators({ subredditName, username }).all();
  return found.length > 0;
}

internal.post('/scheduler/tick', async (c) => {
  const now = Date.now();
  const today = await ensureToday(now);
  await sweepAccounts(today.utcDay, now).catch((error: unknown) => console.error('Sweep failed', error));
  await ensureDailyPost(context.subredditName, today);
  return c.json({});
});

internal.post('/triggers/install', async (c) => {
  await ensureDailyPost(context.subredditName, await ensureToday(Date.now()));
  return c.json<TriggerResponse>({ status: 'success' });
});

internal.post('/menu/pinned-post', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: 'Moderators only' });
  await ensureToday(Date.now());
  const post = await createPost(context.subredditName, "Daily Peak: climb today's course", null);
  await post.sticky(1);
  return c.json<UiResponse>({
    navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id.replace('t3_', '')}`,
  });
});

internal.post('/menu/check-reset', async (c) => {
  if (!(await isModerator())) return c.json<UiResponse>({ showToast: 'Moderators only' });
  const today = await ensureToday(Date.now());
  await ensureDailyPost(context.subredditName, today);
  return c.json<UiResponse>({ showToast: `Daily Peak day ${today.utcDay - today.firstDay + 1} is live` });
});
