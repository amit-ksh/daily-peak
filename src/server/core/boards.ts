import { redis } from '@devvit/web/server';
import type { Card, Row } from '../../shared/api';
import { DEFAULT_LOOK } from '../../shared/looks';

export function readCard(raw: string | null | undefined, fallbackName = 'A climber'): Card {
  if (raw) {
    try {
      const card = JSON.parse(raw) as Card;
      if (card && typeof card.name === 'string') return card;
    } catch {
      // Fall through to a plain card.
    }
  }
  return { name: fallbackName, look: DEFAULT_LOOK, snoo: null };
}

/**
 * Rows of a time board (lowest first) or, with `reverse`, a high-score board,
 * plus the viewer's own row if they are further down.
 */
export async function boardRows(
  board: string,
  cards: string,
  from: number,
  to: number,
  me: string | null,
  reverse = false
): Promise<{ rows: Row[]; mine: Row | null; total: number }> {
  const [range, total] = await Promise.all([
    redis.zRange(board, from, to, { by: 'rank', ...(reverse ? { reverse: true } : {}) }),
    redis.zCard(board),
  ]);
  const members = range.map((r) => r.member);
  const raw = members.length ? await redis.hMGet(cards, members) : [];
  const rows: Row[] = range.map((r, i) => ({
    ...readCard(raw[i]),
    rank: from + i + 1,
    value: r.score,
    me: r.member === me,
  }));
  let mine: Row | null = rows.find((r) => r.me) ?? null;
  if (!mine && me) {
    const [score, rank] = await Promise.all([redis.zScore(board, me), redis.zRank(board, me)]);
    if (score !== undefined && score !== null && rank !== undefined && rank !== null) {
      const [card] = await redis.hMGet(cards, [me]);
      mine = { ...readCard(card), rank: reverse ? total - rank : rank + 1, value: score, me: true };
    }
  }
  return { rows, mine, total };
}

/** 1-based rank on a time board, or null. */
export async function rankOf(board: string, member: string): Promise<number | null> {
  const rank = await redis.zRank(board, member);
  return rank === undefined || rank === null ? null : rank + 1;
}
