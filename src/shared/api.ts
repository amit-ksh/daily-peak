import type { CourseSpec } from './course/generate';
import type { PieceId } from './course/pieces';
import type { Look } from './looks';

export type ErrorCode =
  | 'login'
  | 'bad-request'
  | 'bad-run'
  | 'old-course'
  | 'too-fast'
  | 'not-found'
  | 'not-host'
  | 'room-full'
  | 'not-finished'
  | 'voted'
  | 'flair-in-use'
  | 'failed';

export type Failure = { error: ErrorCode };

/** One person as shown on boards, lobbies and ghosts. */
export interface Card {
  name: string;
  look: Look;
  /** Reddit avatar image, if Reddit has one and it could be read. */
  snoo: string | null;
}

export interface Row extends Card {
  rank: number;
  /** Ticks for time boards, days for the streak board. */
  value: number;
  me: boolean;
}

export interface Medals {
  /** Ticks at or under which a run is gold, silver. Bronze is any finish. */
  gold: number;
  silver: number;
}

export interface FinaleVote {
  /** Pieces offered for tomorrow's finale. */
  options: PieceId[];
  /** The player's sealed pick, once made. */
  mine: PieceId | null;
}

/** Yesterday's most dramatic fall among players who opted in, with what is needed to replay it. */
export interface FailOfDay extends Card {
  replay: string;
  /** Yesterday's course. */
  spec: CourseSpec;
  /** Replay window: from a moment before the drop. */
  from: number;
  tick: number;
  height: number;
  knocked: boolean;
  piece: string | null;
}

export interface DayState {
  utcDay: number;
  /** Day number of the game in this subreddit, from 1. */
  number: number;
  spec: CourseSpec;
  endsAt: number;
  now: number;
  medals: Medals;
  finishers: number;
  /** How today's finale was chosen. */
  finaleVotes: number;
  /** Everyone's verified climbs today, added up. */
  community: Community;
  /** Yesterday's top climber, crowned. */
  crowned: string | null;
  player: {
    signedIn: boolean;
    name: string | null;
    look: Look;
    owned: string[];
    streak: number;
    bestStreak: number;
    /** Today not finished yet and the streak would break at midnight. */
    atRisk: boolean;
    freeze: boolean;
    best: number | null;
    rank: number | null;
    finishes: number;
    golds: number;
    flair: boolean;
    /** Opted in to having their falls picked for Fail of the day. */
    fails: boolean;
  };
  vote: FinaleVote | null;
  fail: FailOfDay | null;
  yesterday: { podium: Row[]; finishers: number } | null;
}

/** An earlier day, opened from that day's post: its course stays climbable, unranked. */
export interface PastDay {
  utcDay: number;
  number: number;
  spec: CourseSpec;
  finaleVotes: number;
  podium: Row[];
  finishers: number;
}

export interface Community {
  /** Metres climbed by all verified summits today, retries included. */
  metres: number;
  climbs: number;
}

/** Messages on the day's realtime channel. */
export type DayMessage = { type: 'climb'; name: string; ticks: number; community: Community };

export const dayChannel = (utcDay: number): string => `day_${utcDay}`;

export interface RunRequest {
  replay: string;
  /** Room code for a room run; absent for the daily course. */
  room?: string;
  round?: number;
}

export interface RunResult {
  ticks: number;
  medal: 'gold' | 'silver' | 'bronze';
  best: number;
  newBest: boolean;
  /** Ranked against everyone else on the same course; null for guests. */
  rank: number | null;
  total: number;
  streak: number;
  /** First finish of the day just extended the streak. */
  streakUp: boolean;
  freezeUsed: boolean;
  unlocked: string[];
  vote: FinaleVote | null;
  saved: boolean;
  community: Community;
}

export interface Ghost extends Card {
  replay: string;
  ticks: number;
  /** Why this ghost was picked, shown on its tag. */
  label: string;
}

export interface LeaderboardResult {
  rows: Row[];
  mine: Row | null;
  total: number;
}

export interface RoomState {
  code: string;
  host: string;
  isHost: boolean;
  round: number;
  spec: CourseSpec;
  /** Server time a synced start goes, or 0 for run-any-time. */
  startAt: number;
  now: number;
  players: Card[];
  board: Row[];
}

/** Messages on a room's realtime channel. */
export type RoomMessage =
  | { type: 'lobby'; players: Card[] }
  | { type: 'start'; round: number; startAt: number; spec: CourseSpec }
  | { type: 'progress'; name: string; checkpoint: number; of: number }
  | { type: 'result'; name: string; ticks: number; board: Row[] };

export const roomChannel = (code: string): string => `room_${code.replace(/[^a-z]/g, '_')}`;
