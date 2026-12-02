import { randomInt, randomUUID } from 'node:crypto';
import { realtime, redis } from '@devvit/web/server';
import { roomChannel, type Card, type Failure, type Ghost, type RoomMessage, type RoomState } from '../../shared/api';
import { COURSE_VERSION, type CourseSpec } from '../../shared/course/generate';
import { FINALES } from '../../shared/course/pieces';
import { boardRows, readCard } from './boards';
import { ensureToday, loadDay } from './day';
import { verify } from './game';
import { ROOM_SECONDS, keys } from './keys';
import { cardOf, readProfile, touchPlayer, type Visitor } from './players';

const MAX_PLAYERS = 8;
const COUNTDOWN_MS = 6000;

// Three short words make a code that is easy to say out loud and type.
const WORDS = (
  'apple bean berry birch cloud comet crumb daisy dune ember fern fig frost glade hazel honey ' +
  'iris jelly kiwi lake lemon lilac maple meadow mint moss nectar oat olive otter pebble pine ' +
  'plum pond poppy quill rain reed river robin sage seed shell sky snow sprout star stone ' +
  'sunny thistle tide toast tulip twig violet wave willow wren yarrow zest acorn bramble clover'
).split(' ');

const send = (code: string, msg: RoomMessage) =>
  realtime.send(roomChannel(code), msg as never).catch((error: unknown) => console.error('Realtime send failed', error));

function cleanCode(code: unknown): string | null {
  if (typeof code !== 'string') return null;
  const c = code.trim().toLowerCase().replace(/\s+/g, '-');
  return /^[a-z]+-[a-z]+-[a-z]+$/.test(c) ? c : null;
}

interface RoomRecord {
  host: string;
  hostName: string;
  round: number;
  spec: CourseSpec;
  startAt: number;
}

async function loadRoom(code: string): Promise<RoomRecord | null> {
  const raw = await redis.hGetAll(keys.room(code));
  if (!raw.spec) return null;
  return {
    host: raw.host ?? '',
    hostName: raw.hostName ?? '',
    round: Number(raw.round ?? 1),
    spec: JSON.parse(raw.spec) as CourseSpec,
    startAt: Number(raw.startAt ?? 0),
  };
}

async function keepAlive(code: string, round: number): Promise<void> {
  for (const key of [keys.room(code), keys.roomCards(code), keys.roomBest(code, round), keys.roomRuns(code, round)]) {
    await redis.expire(key, ROOM_SECONDS);
  }
}

async function players(code: string): Promise<Card[]> {
  return Object.values(await redis.hGetAll(keys.roomCards(code))).map((raw) => readCard(raw));
}

function freshSpec(): CourseSpec {
  return { v: COURSE_VERSION, seed: randomUUID().slice(0, 12), mod: 'classic', finale: FINALES[randomInt(FINALES.length)]! };
}

async function stateOf(code: string, room: RoomRecord, visitor: NonNullable<Visitor>, now: number): Promise<RoomState> {
  const board = await boardRows(keys.roomBest(code, room.round), keys.roomCards(code), 0, MAX_PLAYERS - 1, visitor.id);
  return {
    code,
    host: room.hostName,
    isHost: room.host === visitor.id,
    round: room.round,
    spec: room.spec,
    startAt: room.startAt > now - 120_000 ? room.startAt : 0,
    now,
    players: await players(code),
    board: board.rows,
  };
}

async function addPlayer(code: string, visitor: NonNullable<Visitor>, now: number): Promise<void> {
  await touchPlayer(visitor, now);
  const p = await readProfile(visitor.id);
  await redis.hSet(keys.roomCards(code), { [visitor.id]: JSON.stringify(cardOf(visitor, p)) });
}

export async function createRoom(visitor: Visitor, fresh: boolean, now: number): Promise<RoomState | Failure> {
  if (!visitor) return { error: 'login' };
  let spec: CourseSpec;
  if (fresh) spec = freshSpec();
  else {
    const t = await ensureToday(now);
    const record = await loadDay(t.utcDay);
    if (!record) return { error: 'failed' };
    spec = record.spec;
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = [0, 1, 2].map(() => WORDS[randomInt(WORDS.length)]).join('-');
    if (await redis.exists(keys.room(code))) continue;
    await redis.hSet(keys.room(code), {
      host: visitor.id,
      hostName: visitor.name,
      round: '1',
      spec: JSON.stringify(spec),
      startAt: '0',
      created: String(now),
    });
    await addPlayer(code, visitor, now);
    await keepAlive(code, 1);
    return stateOf(code, (await loadRoom(code))!, visitor, now);
  }
  return { error: 'failed' };
}

export async function joinRoom(visitor: Visitor, rawCode: unknown, now: number): Promise<RoomState | Failure> {
  if (!visitor) return { error: 'login' };
  const code = cleanCode(rawCode);
  if (!code) return { error: 'bad-request' };
  const room = await loadRoom(code);
  if (!room) return { error: 'not-found' };
  const inRoom = await redis.hGet(keys.roomCards(code), visitor.id);
  if (!inRoom) {
    if ((await redis.hLen(keys.roomCards(code))) >= MAX_PLAYERS) return { error: 'room-full' };
    await addPlayer(code, visitor, now);
    await send(code, { type: 'lobby', players: await players(code) });
  }
  await keepAlive(code, room.round);
  return stateOf(code, room, visitor, now);
}

export async function getRoom(visitor: Visitor, rawCode: unknown, now: number): Promise<RoomState | Failure> {
  if (!visitor) return { error: 'login' };
  const code = cleanCode(rawCode);
  const room = code ? await loadRoom(code) : null;
  if (!code || !room) return { error: 'not-found' };
  return stateOf(code, room, visitor, now);
}

/** Host only. Everyone's countdown ends at the same server time. A rematch can use a new course. */
export async function startRoom(visitor: Visitor, rawCode: unknown, fresh: boolean, now: number): Promise<RoomState | Failure> {
  if (!visitor) return { error: 'login' };
  const code = cleanCode(rawCode);
  const room = code ? await loadRoom(code) : null;
  if (!code || !room) return { error: 'not-found' };
  if (room.host !== visitor.id) return { error: 'not-host' };
  const played = (await redis.zCard(keys.roomBest(code, room.round))) > 0;
  if (fresh || played) {
    room.round += 1;
    if (fresh) room.spec = freshSpec();
  }
  room.startAt = now + COUNTDOWN_MS;
  await redis.hSet(keys.room(code), { round: String(room.round), spec: JSON.stringify(room.spec), startAt: String(room.startAt) });
  await keepAlive(code, room.round);
  await send(code, { type: 'start', round: room.round, startAt: room.startAt, spec: room.spec });
  return stateOf(code, room, visitor, now);
}

export async function roomProgress(visitor: Visitor, rawCode: unknown, checkpoint: unknown, of: unknown): Promise<{ ok: true } | Failure> {
  if (!visitor) return { error: 'login' };
  const code = cleanCode(rawCode);
  if (!code || typeof checkpoint !== 'number' || typeof of !== 'number') return { error: 'bad-request' };
  if (!(await redis.hGet(keys.roomCards(code), visitor.id))) return { error: 'not-found' };
  await send(code, { type: 'progress', name: visitor.name, checkpoint: Math.max(0, Math.min(30, Math.floor(checkpoint))), of: Math.floor(of) });
  return { ok: true };
}

export async function submitRoomRun(
  visitor: Visitor,
  rawCode: unknown,
  round: unknown,
  replay: unknown,
  now: number
): Promise<{ ticks: number; best: number; rank: number; board: RoomState['board'] } | Failure> {
  if (!visitor) return { error: 'login' };
  const code = cleanCode(rawCode);
  const room = code ? await loadRoom(code) : null;
  if (!code || !room) return { error: 'not-found' };
  if (round !== room.round) return { error: 'old-course' };
  if (!(await redis.hGet(keys.roomCards(code), visitor.id))) await addPlayer(code, visitor, now);
  const ticks = verify(room.spec, replay);
  if (ticks === null) return { error: 'bad-run' };
  const board = keys.roomBest(code, room.round);
  const old = await redis.zScore(board, visitor.id);
  if (old === undefined || old === null || ticks < old) {
    await redis.zAdd(board, { member: visitor.id, score: ticks });
    await redis.hSet(keys.roomRuns(code, room.round), { [visitor.id]: replay as string });
  }
  await keepAlive(code, room.round);
  const rows = await boardRows(board, keys.roomCards(code), 0, MAX_PLAYERS - 1, visitor.id);
  await send(code, { type: 'result', name: visitor.name, ticks, board: rows.rows });
  return { ticks, best: Math.min(ticks, old ?? Infinity), rank: rows.mine?.rank ?? 0, board: rows.rows };
}

export async function roomGhosts(visitor: Visitor, rawCode: unknown): Promise<{ ghosts: Ghost[] } | Failure> {
  if (!visitor) return { error: 'login' };
  const code = cleanCode(rawCode);
  const room = code ? await loadRoom(code) : null;
  if (!code || !room) return { error: 'not-found' };
  const range = await redis.zRange(keys.roomBest(code, room.round), 0, MAX_PLAYERS - 1, { by: 'rank' });
  if (!range.length) return { ghosts: [] };
  const ids = range.map((r) => r.member);
  const [runs, cards] = await Promise.all([redis.hMGet(keys.roomRuns(code, room.round), ids), redis.hMGet(keys.roomCards(code), ids)]);
  const ghosts: Ghost[] = [];
  range.forEach((r, i) => {
    const replay = runs[i];
    if (replay) ghosts.push({ ...readCard(cards[i]), replay, ticks: r.score, label: r.member === visitor.id ? 'Your best' : 'Room' });
  });
  return { ghosts };
}
