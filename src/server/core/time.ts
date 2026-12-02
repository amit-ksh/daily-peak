const DAY_MS = 86_400_000;

/**
 * A day closes a few seconds late, so a placement accepted just before midnight
 * has landed before the night is resolved from it.
 */
export const CLOSING_GRACE_MS = 8_000;

export const utcDayOf = (now: number): number => Math.floor(now / DAY_MS);
export const endOfDay = (utcDay: number): number => (utcDay + 1) * DAY_MS;
export const daysFromNow = (now: number, days: number): Date => new Date(now + days * DAY_MS);
