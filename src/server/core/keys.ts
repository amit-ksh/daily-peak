/** Nothing that names a player lives longer than this after their last visit. */
export const RETENTION_DAYS = 30;
export const KEEP_SECONDS = RETENTION_DAYS * 86_400;
/** Replays are big; only the last few days are kept for ghosts. */
export const REPLAY_SECONDS = 3 * 86_400;
export const ROOM_SECONDS = 86_400;

export const keys = {
  secret: 'ur:secret',
  today: 'ur:today',
  dayLock: 'ur:lock:day',
  /** { spec, finaleVotes } for a day, written once when the day opens. */
  spec: (utcDay: number) => `ur:${utcDay}:spec`,
  /** userId > best verified ticks. */
  best: (utcDay: number) => `ur:${utcDay}:best`,
  /** userId > replay of that best run. */
  runs: (utcDay: number) => `ur:${utcDay}:runs`,
  /** userId > card (name, look, avatar) at the time of the run. */
  cards: (utcDay: number) => `ur:${utcDay}:cards`,
  /** userId > finale piece picked for the next day. Sealed until the next day opens. */
  votes: (utcDay: number) => `ur:${utcDay}:votes`,
  /** Metres and climbs added up from every verified summit of the day. */
  metres: (utcDay: number) => `ur:${utcDay}:metres`,
  climbs: (utcDay: number) => `ur:${utcDay}:climbs`,
  /** Podium and finisher count, written when the day closes. */
  summary: (utcDay: number) => `ur:${utcDay}:summary`,
  /** The day's most dramatic opted-in fall so far: { user, score, card, replay, fall }. */
  fail: (utcDay: number) => `ur:${utcDay}:fail`,
  /** Current streaks, for the streak board. Stale rows are dropped when read. */
  streaks: 'ur:streaks',
  user: (user: string) => `ur:user:${user}`,
  userLock: (user: string) => `ur:lock:user:${user}`,
  rate: (user: string) => `ur:rate:${user}`,
  /** Who has data here > when to next check the account still exists. */
  players: 'ur:players',
  dailyPost: (utcDay: number) => `ur:${utcDay}:post`,
  /** Ghost share code > { day, user }. */
  share: (code: string) => `ur:share:${code}`,
  room: (code: string) => `ur:room:${code}`,
  roomCards: (code: string) => `ur:room:${code}:cards`,
  roomBest: (code: string, round: number) => `ur:room:${code}:${round}:best`,
  roomRuns: (code: string, round: number) => `ur:room:${code}:${round}:runs`,
} as const;
