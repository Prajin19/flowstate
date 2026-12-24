const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Limits that keep one person from using up the shared hosting allowance. */
export const MAX_ACTIVE_ACTIVITIES = 500;
export const MAX_SUBTASKS = 50;

export interface UsageLimit {
  max: number;
  windowMs: number;
}

export const CHANGES_PER_USER: UsageLimit = { max: 120, windowMs: MINUTE };
export const EXPORTS_PER_USER: UsageLimit = { max: 20, windowMs: HOUR };
