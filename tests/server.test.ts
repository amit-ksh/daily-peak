import { createDevvitTest } from '@devvit/test/server/vitest';
import { redis } from '@devvit/web/server';
import { expect } from 'vitest';
import type { RoomState, RunResult } from '../src/shared/api';
import { buildCourse, type CourseSpec } from '../src/shared/course/generate';
import { decodeReplay, encodeReplay, worstFall } from '../src/shared/sim/replay';
import type { Input } from '../src/shared/sim/step';
import { ensureToday, loadDay, tallyFinale, tomorrowsOptions } from '../src/server/core/day';
import { getGhosts, getLeaderboard, getState, ghostByCode, setLook, shareGhost, submitDaily, voteFinale } from '../src/server/core/game';
import { keys } from '../src/server/core/keys';
import { extendStreak, liveStreak, readProfile, type Profile } from '../src/server/core/players';
import { setFails } from '../src/server/core/fails';
import { forgetPlayer } from '../src/server/core/privacy';
import { postTitle } from '../src/server/core/post';
import { createRoom, joinRoom, startRoom, submitRoomRun } from '../src/server/core/rooms';

const test = createDevvitTest({ username: 'climber', userId: 't2_climber' });

const NOON = Date.parse('2026-12-03T12:00:00Z');
const DAY = 86_400_000;
const player = (i: number) => ({ id: `t2_player${i}`, name: `player${i}` });

/** A course of just the start pad and the summit, so holding forward finishes it. */
const SHORT: CourseSpec = { v: 1, seed: 'short', mod: 'classic', finale: 'hops', pieces: [] };

async function useShortCourse(now: number): Promise<number> {
  const { utcDay } = await ensureToday(now);
  const record = (await loadDay(utcDay))!;
  await redis.set(keys.spec(utcDay), JSON.stringify({ ...record, spec: SHORT, par: buildCourse(SHORT).world.par }));
  return utcDay;
}

/** Hold forward for `ticks`, after `wait` idle ticks. Slower runs wait longer. */
function walk(wait = 0, ticks = 600): string {
  const idle: Input = { dir: 0, mag: 0, jump: false, dive: false };
  const go: Input = { dir: 64, mag: 7, jump: false, dive: false };
  return encodeReplay([...Array.from({ length: wait }, () => idle), ...Array.from({ length: ticks }, () => go)]);
}

const ok = <T extends object>(r: T | { error: string }): T => {
  if ('error' in r) throw new Error(`Unexpected ${r.error}`);
  return r;
};

test('a guest run is verified and timed but not saved', async () => {
  const day = await useShortCourse(NOON);
  const result = ok(await submitDaily(null, walk(), NOON));
  expect(result.ticks).toBeGreaterThan(60);
  expect(result.saved).toBe(false);
  expect(await redis.zCard(keys.best(day))).toBe(0);
});

test('forged and unfinished runs are refused', async () => {
  await useShortCourse(NOON);
  expect(await submitDaily(player(1), 'not a replay!', NOON)).toEqual({ error: 'bad-run' });
  expect(await submitDaily(player(1), walk(0, 30), NOON)).toEqual({ error: 'bad-run' });
  expect(await submitDaily(player(1), 12, NOON)).toEqual({ error: 'bad-run' });
});

test('a first finish saves the best, ranks, starts a streak and unlocks the beanie', async () => {
  const day = await useShortCourse(NOON);
  const first = ok(await submitDaily(player(1), walk(30), NOON)) as RunResult;
  expect(first).toMatchObject({ saved: true, newBest: true, rank: 1, total: 1, streak: 1, streakUp: true });
  expect(first.unlocked).toContain('Beanie');
  expect(first.vote?.options).toHaveLength(3);

  // A slower run does not replace the best; a faster one does.
  await redis.del(keys.rate('t2_player1'));
  const slower = ok(await submitDaily(player(1), walk(90), NOON));
  expect(slower).toMatchObject({ newBest: false, best: first.ticks, streakUp: false });
  await redis.del(keys.rate('t2_player1'));
  const faster = ok(await submitDaily(player(1), walk(0), NOON));
  expect(faster.newBest).toBe(true);
  expect(await redis.zScore(keys.best(day), 't2_player1')).toBe(faster.ticks);

  const state = await getState(player(1), NOON);
  expect(state.player).toMatchObject({ best: faster.ticks, rank: 1, streak: 1, finishes: 1, atRisk: false });
  expect(state.player.owned).toContain('beanie');
});

test('runs in quick succession are throttled', async () => {
  await useShortCourse(NOON);
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await submitDaily(player(2), walk(i), NOON));
  expect(results.filter((r) => 'error' in r && r.error === 'too-fast').length).toBeGreaterThan(0);
});

test('streaks extend on consecutive days, lapse after a gap, and a freeze covers one miss', () => {
  const p: Profile = { name: 'x', look: { color: 'mint', hat: 'none', face: 'happy' }, snoo: null, snooAt: 0, streak: 0, bestStreak: 0, lastDay: -10, freeze: false, finishes: 0, golds: 0, flair: '', fails: false };
  for (let d = 100; d < 107; d++) extendStreak(p, d);
  expect(p.streak).toBe(7);
  expect(p.freeze).toBe(true);
  expect(liveStreak(p, 108)).toBe(7);
  expect(extendStreak(p, 108)).toEqual({ streakUp: true, freezeUsed: true });
  expect(p.streak).toBe(8);
  expect(p.freeze).toBe(false);
  expect(liveStreak(p, 111)).toBe(0);
  extendStreak(p, 111);
  expect(p.streak).toBe(1);
  expect(p.bestStreak).toBe(8);
});

test('streak across real days through the API', async () => {
  for (let d = 0; d < 3; d++) {
    await useShortCourse(NOON + d * DAY);
    await redis.del(keys.rate('t2_player3'));
    const r = ok(await submitDaily(player(3), walk(), NOON + d * DAY));
    expect(r.streak).toBe(d + 1);
  }
  const later = await getState(player(3), NOON + 5 * DAY);
  expect(later.player.streak).toBe(0);
  expect(later.player.bestStreak).toBe(3);
});

test('finishers get one sealed vote, and the votes pick tomorrow\'s finale', async () => {
  const day = await useShortCourse(NOON);
  const options = await tomorrowsOptions(day);
  expect(await voteFinale(player(4), options[1], NOON)).toEqual({ error: 'not-finished' });
  for (let i = 4; i < 7; i++) ok(await submitDaily(player(i), walk(i), NOON));
  expect(await voteFinale(player(4), 'hops', NOON)).toEqual({ error: 'bad-request' });
  expect(ok(await voteFinale(player(4), options[1], NOON)).mine).toBe(options[1]);
  expect(await voteFinale(player(4), options[2], NOON)).toEqual({ error: 'voted' });
  ok(await voteFinale(player(5), options[1], NOON));
  ok(await voteFinale(player(6), options[2], NOON));

  const next = await getState(null, NOON + DAY);
  expect(next.spec.finale).toBe(options[1]);
  expect(next.finaleVotes).toBe(3);
  expect(next.yesterday?.finishers).toBe(3);
  expect(next.yesterday?.podium).toHaveLength(3);
});

test('tally ignores junk and breaks ties by a fixed order', () => {
  expect(tallyFinale('s', ['hammers', 'tiles', 'lift'], ['nope', 'x'])).toEqual({ winner: null, total: 0 });
  const a = tallyFinale('s', ['hammers', 'tiles', 'lift'], ['tiles', 'lift']);
  const b = tallyFinale('s', ['hammers', 'tiles', 'lift'], ['lift', 'tiles']);
  expect(a.winner).toBe(b.winner);
  expect(a.total).toBe(2);
});

test('leaderboard, ghosts and shared ghost codes', async () => {
  await useShortCourse(NOON);
  for (let i = 10; i < 16; i++) ok(await submitDaily(player(i), walk((i - 10) * 20), NOON));
  const board = await getLeaderboard(player(13), 'today', NOON);
  expect(board.rows.map((r) => r.name)).toEqual(['player10', 'player11', 'player12', 'player13', 'player14', 'player15']);
  expect(board.rows[3]!.me).toBe(true);

  const fresh = await getGhosts(player(99), NOON);
  expect(fresh.ghosts.length).toBeGreaterThan(1);
  expect(fresh.ghosts[0]!.label).toBe('Leader');
  const retry = await getGhosts(player(13), NOON);
  expect(retry.ghosts.map((g) => g.label)).toContain('Your best');

  const { code } = ok(await shareGhost(player(12), NOON));
  const shared = ok(await ghostByCode(code, NOON));
  expect(shared.ghost.name).toBe('player12');
  expect(await ghostByCode(code, NOON + DAY)).toEqual({ error: 'old-course' });
  expect(await ghostByCode('zzzzzz', NOON)).toEqual({ error: 'not-found' });

  const streaks = await getLeaderboard(player(10), 'streak', NOON);
  expect(streaks.rows.length).toBe(6);
  expect(streaks.rows.every((r) => r.value === 1)).toBe(true);
});

test('looks are limited to what was earned', async () => {
  expect(ok(await setLook(player(20), { color: 'gold', hat: 'crown', face: 'sleepy' }, NOON)).look).toEqual({ color: 'mint', hat: 'none', face: 'sleepy' });
  await useShortCourse(NOON);
  ok(await submitDaily(player(20), walk(), NOON));
  expect(ok(await setLook(player(20), { color: 'sky', hat: 'beanie' }, NOON)).look).toMatchObject({ color: 'sky', hat: 'beanie' });
  expect((await readProfile('t2_player20')).look.hat).toBe('beanie');
});

test('rooms: create, join, host-only start, verified runs and a shared board', async () => {
  await useShortCourse(NOON);
  const room = ok(await createRoom(player(30), false, NOON)) as RoomState;
  expect(room.code).toMatch(/^[a-z]+-[a-z]+-[a-z]+$/);
  expect(room.isHost).toBe(true);
  expect(room.spec.pieces).toEqual([]);
  const joined = ok(await joinRoom(player(31), room.code.toUpperCase(), NOON)) as RoomState;
  expect(joined.players.map((p) => p.name).sort()).toEqual(['player30', 'player31']);
  expect(await startRoom(player(31), room.code, false, NOON)).toEqual({ error: 'not-host' });
  const started = ok(await startRoom(player(30), room.code, false, NOON)) as RoomState;
  expect(started.startAt).toBe(NOON + 6000);

  ok(await submitRoomRun(player(31), room.code, started.round, walk(10), NOON));
  const second = ok(await submitRoomRun(player(30), room.code, started.round, walk(0), NOON));
  expect(second.rank).toBe(1);
  expect(second.board.map((r) => r.name)).toEqual(['player30', 'player31']);
  expect(await submitRoomRun(player(30), room.code, started.round - 1, walk(0), NOON)).toEqual({ error: 'old-course' });
  expect(await submitRoomRun(player(30), room.code, started.round, 'junk', NOON)).toEqual({ error: 'bad-run' });

  // A rematch opens a new round with a new course.
  const rematch = ok(await startRoom(player(30), room.code, true, NOON + 60_000)) as RoomState;
  expect(rematch.round).toBe(started.round + 1);
  expect(rematch.spec.seed).not.toBe(started.spec.seed);
  expect(rematch.board).toEqual([]);
  expect(await joinRoom(player(32), 'no-such-room', NOON)).toEqual({ error: 'not-found' });
});

test('forgetting a player removes their runs, card and streak row', async () => {
  const day = await useShortCourse(NOON);
  ok(await submitDaily(player(40), walk(), NOON));
  await forgetPlayer('t2_player40', day);
  expect(await redis.zScore(keys.best(day), 't2_player40')).toBeUndefined();
  expect(await redis.hGet(keys.runs(day), 't2_player40')).toBeUndefined();
  expect(await redis.zScore(keys.streaks, 't2_player40')).toBeUndefined();
  expect(await redis.exists(keys.user('t2_player40'))).toBe(0);
});

test('every saved summit adds to the subreddit climb; guests do not', async () => {
  const day = await useShortCourse(NOON);
  const height = Number((await loadDay(day))!.height ?? 0);
  ok(await submitDaily(null, walk(), NOON));
  const a = ok(await submitDaily(player(50), walk(), NOON));
  await redis.del(keys.rate('t2_player50'));
  const b = ok(await submitDaily(player(50), walk(5), NOON));
  expect(a.community.climbs).toBe(1);
  expect(b.community).toEqual({ climbs: 2, metres: 2 * height });
  const state = await getState(null, NOON);
  expect(state.community.climbs).toBe(2);
});

test('the day\'s top climber is crowned, earns the crown hat, and the vote is credited in the title', async () => {
  const day = await useShortCourse(NOON);
  ok(await submitDaily(player(60), walk(0), NOON));
  ok(await submitDaily(player(61), walk(40), NOON));
  const options = await tomorrowsOptions(day);
  ok(await voteFinale(player(60), options[0], NOON));
  const next = await getState(player(60), NOON + DAY);
  expect(next.crowned).toBe('player60');
  expect(next.player.owned).toContain('crown');
  expect((await getState(player(61), NOON + DAY)).player.owned).not.toContain('crown');
  // Closing the same day again must not crown twice.
  expect((await readProfile('t2_player60')).tops).toBe(1);
  const title = await postTitle(await ensureToday(NOON + DAY));
  expect(title).toContain('picked by 1 vote');
  expect(title).toContain("Yesterday's best");
});
/** Walk off the side of the start pad, wait for the respawn, then climb to the summit. */
function fallThenWalk(sideTicks = 120): string {
  const side: Input = { dir: 0, mag: 7, jump: false, dive: false };
  const idle: Input = { dir: 0, mag: 0, jump: false, dive: false };
  const go: Input = { dir: 64, mag: 7, jump: false, dive: false };
  return encodeReplay([
    ...Array.from({ length: sideTicks }, () => side),
    ...Array.from({ length: 120 }, () => idle),
    ...Array.from({ length: 700 }, () => go),
  ]);
}

test('fail of the day: only opted-in falls, shown the next day, gone on opt-out', async () => {
  const day = await useShortCourse(NOON);
  const run = fallThenWalk();
  const fall = worstFall(buildCourse(SHORT).world, decodeReplay(run)!);
  expect(fall).not.toBeNull();
  expect(fall!.from).toBeLessThan(fall!.tick);

  // Not opted in: a fall is never stored.
  ok(await submitDaily(player(1), run, NOON));
  expect(await redis.get(keys.fail(day))).toBeUndefined();

  expect(ok(await setFails(player(2), true, day, NOON))).toEqual({ fails: true });
  expect(await setFails(null, true, day, NOON)).toEqual({ error: 'login' });
  expect(await setFails(player(2), 'yes', day, NOON)).toEqual({ error: 'bad-request' });
  ok(await submitDaily(player(2), run, NOON));
  // A clean run does not replace a fall.
  await redis.del(keys.rate('t2_player2'));
  ok(await submitDaily(player(2), walk(), NOON));
  expect((await getState(player(2), NOON)).player.fails).toBe(true);

  const next = await getState(player(3), NOON + DAY);
  expect(next.fail).toMatchObject({ name: 'player2', replay: run, tick: fall!.tick, from: fall!.from });
  expect(next.fail!.spec).toEqual(SHORT);

  ok(await setFails(player(2), false, day + 1, NOON + DAY));
  expect((await getState(player(3), NOON + DAY)).fail).toBeNull();
});

test('fail of the day is forgotten with the account', async () => {
  const day = await useShortCourse(NOON);
  ok(await setFails(player(4), true, day, NOON));
  ok(await submitDaily(player(4), fallThenWalk(), NOON));
  expect(await redis.get(keys.fail(day))).toBeTruthy();
  await forgetPlayer('t2_player4', day);
  expect(await redis.get(keys.fail(day))).toBeUndefined();
});
