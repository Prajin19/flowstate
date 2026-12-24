/** Settings the hosted app needs. Used by middleware too, so it can't import Node-only code. */
export const AUTH_COOKIE_PREFIX = "flowstate";
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 200;
export const MAX_NAME_LENGTH = 80;
export const LEGACY_OWNER_ID = "legacy-owner";

const MIN_SECRET_LENGTH = 32;
const DEV_URL = "http://localhost:3000";
const DEV_SECRET = "development-only-secret-not-for-hosting";

export interface AuthSettings {
  secret: string;
  baseURL: string;
}

function isUsableUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
    return url.protocol === "https:" || (url.protocol === "http:" && local);
  } catch {
    return false;
  }
}

/** Returns null when a setting is missing or weak, so a half-finished setup never opens the app. */
export function getAuthSettings(): AuthSettings | null {
  const isDev = process.env.NODE_ENV === "development";
  const secret = process.env.BETTER_AUTH_SECRET?.trim() || (isDev ? DEV_SECRET : "");
  const baseURL = process.env.BETTER_AUTH_URL?.trim() || (isDev ? DEV_URL : "");
  if (secret.length < MIN_SECRET_LENGTH || !isUsableUrl(baseURL)) return null;
  return { secret, baseURL: new URL(baseURL).origin };
}
