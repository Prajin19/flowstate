export const XP_PER_FOCUS_MIN = 2;
export const XP_PER_COMPLETION = 25;

export const xpForSession = (ms: number) => Math.floor(ms / 60000) * XP_PER_FOCUS_MIN;
export const xpForCompletion = (priority: number) => XP_PER_COMPLETION + Math.max(0, priority - 1) * 5;
export const levelFromXp = (xp: number) => Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
export const xpForLevel = (level: number) => (level - 1) ** 2 * 100;
export const dailyGoalMet = (focusMs: number, goalMin: number) => focusMs >= goalMin * 60000;

/** days: ISO date strings (YYYY-MM-DD) with activity. Streak counts back from today (or yesterday). */
export function currentStreak(days: string[], today: string): number {
  const set = new Set(days);
  const d = new Date(today + "T00:00:00Z");
  if (!set.has(today)) d.setUTCDate(d.getUTCDate() - 1);
  let n = 0;
  while (set.has(d.toISOString().slice(0, 10))) { n++; d.setUTCDate(d.getUTCDate() - 1); }
  return n;
}
