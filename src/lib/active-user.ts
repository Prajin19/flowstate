/** Sent with each request so a page opened by one person can't act on another person's account. */
export const ACTIVE_USER_HEADER = "x-flowstate-user";

let activeUserId: string | null = null;

/**
 * Records whose page this browser tab is showing. The first person stays until a full page load,
 * because their data is still in memory. Returns false if someone else has signed in since then.
 */
export function setActiveUser(userId: string): boolean {
  // The server handles many people at once, so it must never remember one.
  if (typeof window === "undefined") return true;
  activeUserId ??= userId;
  return activeUserId === userId;
}

export function getActiveUser(): string | null {
  return activeUserId;
}

/** Keeps saved settings and tab messages separate for people who share a browser. */
export function userScopedKey(base: string): string {
  return activeUserId ? `${base}:${activeUserId}` : base;
}
