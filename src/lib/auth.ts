/**
 * Private single-user login. This module runs in both middleware (Edge) and Node, so it only uses
 * Web Crypto. Password hashing lives in `password.ts`, which needs Node.
 */
export const SESSION_COOKIE = "flowstate_session";
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

export interface AuthConfig {
  passwordHash: string;
  sessionSecret: string;
}

/** Returns null unless both settings are present and usable, so a half-finished setup never unlocks the app. */
export function getAuthConfig(): AuthConfig | null {
  const passwordHash = process.env.APP_PASSWORD_HASH?.trim() ?? "";
  const sessionSecret = process.env.SESSION_SECRET?.trim() ?? "";
  if (!passwordHash || sessionSecret.length < MIN_SECRET_LENGTH) return null;
  return { passwordHash, sessionSecret };
}

/** Local development may run without a login, but only when neither setting has been filled in. */
export function isLoginOptional(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    !process.env.APP_PASSWORD_HASH?.trim() &&
    !process.env.SESSION_SECRET?.trim()
  );
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** The password hash is part of the key, so changing the password signs out every device. */
async function sessionKey(config: AuthConfig): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`${config.sessionSecret}\n${config.passwordHash}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function createSessionToken(
  config: AuthConfig,
  nowMs: number = Date.now()
): Promise<string> {
  const payload = `v1.${Math.floor(nowMs / 1000) + SESSION_MAX_AGE_SECONDS}`;
  const signature = await crypto.subtle.sign(
    "HMAC",
    await sessionKey(config),
    new TextEncoder().encode(payload)
  );
  return `${payload}.${toHex(signature)}`;
}

export async function verifySessionToken(
  token: string | undefined,
  config: AuthConfig,
  nowMs: number = Date.now()
): Promise<boolean> {
  const match = /^(v1\.(\d{1,12}))\.([0-9a-f]{64})$/.exec(token ?? "");
  if (!match) return false;
  const signature = fromHex(match[3]);
  if (!signature || Number(match[2]) * 1000 <= nowMs) return false;
  return crypto.subtle.verify(
    "HMAC",
    await sessionKey(config),
    signature,
    new TextEncoder().encode(match[1])
  );
}

/** Only allows paths on this site, so `/login?next=` can't send you to another website. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  try {
    const base = "http://flowstate.invalid";
    const url = new URL(next, base);
    if (url.origin !== base || url.pathname.startsWith("//")) return "/";
    if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return "/";
    return `${url.pathname}${url.search}`;
  } catch {
    return "/";
  }
}
