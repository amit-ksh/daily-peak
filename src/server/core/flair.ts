import { context, reddit, redis } from '@devvit/web/server';
import type { Failure } from '../../shared/api';
import { keys } from './keys';
import { readProfile, saveProfile, touchPlayer, type Visitor } from './players';

const PREFIX = 'Daily Peak';

/** Flair text from the best streak. Opt-in only. */
export const titleFor = (bestStreak: number, crowned = false): string =>
  crowned ? `${PREFIX} · top climber` : bestStreak >= 2 ? `${PREFIX} · ${bestStreak} day streak` : `${PREFIX} climber`;

/** Yesterday's top climber keeps the crown flair for the whole of today. */
const isCrowned = async (user: string, utcDay: number): Promise<boolean> =>
  (await redis.hGet(keys.summary(utcDay - 1) + ':crowned', 'user')) === user;

const isOurs = (text: string): boolean => text.startsWith(PREFIX);

async function flairOnReddit(name: string): Promise<string> {
  const subreddit = await reddit.getCurrentSubreddit();
  const { users } = await subreddit.getUserFlair({ usernames: [name] });
  const row = users.find((user) => !user.user || user.user.toLowerCase() === name.toLowerCase());
  return row?.flairText ?? '';
}

/** Never replaces flair this game did not write. */
export async function setFlair(visitor: Visitor, subredditName: string, on: boolean, now: number): Promise<{ flair: boolean } | Failure> {
  if (!visitor) return { error: 'login' };
  const existing = await flairOnReddit(visitor.name);
  if (!on) {
    if (isOurs(existing)) await reddit.removeUserFlair(subredditName, visitor.name);
    await saveProfile(visitor.id, { flair: '' });
    return { flair: false };
  }
  if (existing && !isOurs(existing)) return { error: 'flair-in-use' };
  await touchPlayer(visitor, now);
  const text = titleFor((await readProfile(visitor.id)).bestStreak);
  await reddit.setUserFlair({ subredditName, username: visitor.name, text });
  await saveProfile(visitor.id, { flair: text });
  return { flair: true };
}

/** After a run: keep opted-in flair in step with the best streak. */
export async function refreshFlair(visitor: Visitor, subredditName: string, utcDay: number): Promise<void> {
  if (!visitor) return;
  const profile = await readProfile(visitor.id);
  if (!profile.flair) return;
  const text = titleFor(profile.bestStreak, await isCrowned(visitor.id, utcDay));
  if (text === profile.flair) return;
  if (!isOurs(await flairOnReddit(visitor.name))) {
    await saveProfile(visitor.id, { flair: '' });
    return;
  }
  await reddit.setUserFlair({ subredditName, username: visitor.name, text });
  await saveProfile(visitor.id, { flair: text });
}

/** Called when a day closes: the top climber's opted-in flair becomes the crown. */
export async function crownFlair(user: string): Promise<void> {
  const profile = await readProfile(user);
  if (!profile.flair || !profile.name || !context.subredditName) return;
  if (!isOurs(await flairOnReddit(profile.name))) return;
  const text = titleFor(profile.bestStreak, true);
  await reddit.setUserFlair({ subredditName: context.subredditName, username: profile.name, text });
  await saveProfile(user, { flair: text });
}