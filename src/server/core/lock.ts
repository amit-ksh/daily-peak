import { randomUUID } from 'node:crypto';
import { redis } from '@devvit/web/server';

/** Runs `work` if the lock is free. Returns undefined if someone else holds it. */
export async function withLock<T>(
  key: string,
  seconds: number,
  work: () => Promise<T>
): Promise<T | undefined> {
  const token = randomUUID();
  await redis.set(key, token, { nx: true, expiration: new Date(Date.now() + seconds * 1000) });
  if ((await redis.get(key)) !== token) return undefined;
  try {
    return await work();
  } finally {
    if ((await redis.get(key)) === token) await redis.del(key);
  }
}
