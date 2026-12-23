import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  safeNextPath,
  verifySessionToken,
} from "../src/lib/auth";
import { hashPassword, verifyPassword } from "../src/lib/password";
import { config as middlewareConfig, middleware } from "../src/middleware";

const HOST = "flowstate.example";
const auth = { passwordHash: "scrypt:c2FsdA:a2V5", sessionSecret: "s".repeat(43) };

function request(
  pathname: string,
  init: { method?: string; headers?: Record<string, string>; host?: string } = {}
) {
  const host = init.host ?? HOST;
  return new NextRequest(`https://${host}${pathname}`, {
    method: init.method ?? "GET",
    headers: { host, ...init.headers },
  });
}

const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_PASSWORD_HASH", auth.passwordHash);
  vi.stubEnv("SESSION_SECRET", auth.sessionSecret);
});
afterEach(() => vi.unstubAllEnvs());

describe("password hashing", () => {
  it("accepts only the right password and never stores it", async () => {
    const stored = await hashPassword("correct horse battery");
    expect(stored).not.toContain("correct");
    expect(stored).not.toContain("$");
    expect(await verifyPassword("correct horse battery", stored)).toBe(true);
    expect(await verifyPassword("correct horse batterY", stored)).toBe(false);
    expect(await verifyPassword("anything", "not-a-hash")).toBe(false);
    expect(await verifyPassword("", "scrypt::")).toBe(false);
  });
});

describe("session tokens", () => {
  it("rejects expired, edited and foreign tokens", async () => {
    const now = Date.UTC(2026, 11, 23);
    const token = await createSessionToken(auth, now);
    expect(await verifySessionToken(token, auth, now)).toBe(true);

    const expiry = now + SESSION_MAX_AGE_SECONDS * 1000;
    expect(await verifySessionToken(token, auth, expiry - 1000)).toBe(true);
    expect(await verifySessionToken(token, auth, expiry)).toBe(false);

    const [version, exp, signature] = token.split(".");
    expect(await verifySessionToken(`${version}.${Number(exp) + 1}.${signature}`, auth, now)).toBe(false);
    expect(await verifySessionToken(undefined, auth, now)).toBe(false);
    expect(await verifySessionToken(token, { ...auth, passwordHash: "changed" }, now)).toBe(false);
    expect(await verifySessionToken(token, { ...auth, sessionSecret: "x".repeat(43) }, now)).toBe(false);
  });
});

describe("safeNextPath", () => {
  it("keeps paths on this site and drops everything else", () => {
    expect(safeNextPath("/review?week=1")).toBe("/review?week=1");
    for (const bad of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/.//evil.example",
      "javascript:alert(1)",
      "/login?next=/login",
      "/api/export",
      "",
      null,
    ]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });
});

describe("middleware access control", () => {
  /** Finds every page and API route on disk, so a newly added one is checked automatically. */
  function appPaths(): string[] {
    const appDir = path.resolve(__dirname, "../src/app");
    return (fs.readdirSync(appDir, { recursive: true }) as string[])
      .map((file) => file.replace(/\\/g, "/"))
      .filter((file) => /(^|\/)(page\.tsx|route\.ts)$/.test(file))
      .map((file) => `/${file.replace(/\/?(page\.tsx|route\.ts)$/, "").replace(/\[\w+\]/g, "abc")}`);
  }
  const PUBLIC = ["/login", "/api/auth/login", "/api/auth/logout", "/api/health"];

  it("locks every page and API route except the public ones", async () => {
    const paths = appPaths();
    expect(paths).toEqual(expect.arrayContaining(["/", "/player", "/review", "/api/export", "/api/activities/abc"]));
    const matcher = new RegExp(`^${middlewareConfig.matcher[0]}$`);

    for (const pathname of paths) {
      expect(matcher.test(pathname), `${pathname} skips the middleware`).toBe(true);
      const res = await middleware(request(pathname));
      if (PUBLIC.includes(pathname)) {
        expect(passedThrough(res), pathname).toBe(true);
      } else if (pathname.startsWith("/api/")) {
        expect(res.status, pathname).toBe(401);
      } else {
        expect(res.status, pathname).toBe(307);
        expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
      }
    }
  });

  it("opens the app with a valid session and rejects a fake one", async () => {
    const cookie = `${SESSION_COOKIE}=${await createSessionToken(auth)}`;
    expect(passedThrough(await middleware(request("/api/state", { headers: { cookie } })))).toBe(true);
    const fake = `${SESSION_COOKIE}=v1.9999999999.${"0".repeat(64)}`;
    expect((await middleware(request("/api/state", { headers: { cookie: fake } }))).status).toBe(401);

    const fromLogin = await middleware(request("/login?next=/review", { headers: { cookie } }));
    expect(new URL(fromLogin.headers.get("location")!).pathname).toBe("/review");
  });

  it("stays locked in production when the login settings are missing or too weak", async () => {
    vi.stubEnv("SESSION_SECRET", "short");
    expect((await middleware(request("/api/state"))).status).toBe(401);
    vi.stubEnv("SESSION_SECRET", "");
    vi.stubEnv("APP_PASSWORD_HASH", "");
    expect((await middleware(request("/api/state", { host: "localhost:3000" }))).status).toBe(401);
  });

  it("allows development without a login on localhost only, and not when half set up", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("APP_PASSWORD_HASH", "");
    expect((await middleware(request("/api/state", { host: "localhost:3000" }))).status).toBe(401);
    vi.stubEnv("SESSION_SECRET", "");
    expect(passedThrough(await middleware(request("/api/state", { host: "localhost:3000" })))).toBe(true);
    expect((await middleware(request("/api/state", { host: "rebind.example" }))).status).toBe(403);
  });

  it("blocks changes from other websites even when you are signed in", async () => {
    const cookie = `${SESSION_COOKIE}=${await createSessionToken(auth)}`;
    const send = async (headers: Record<string, string>, method = "POST") =>
      middleware(request("/api/activities", { method, headers: { cookie, ...headers } }));

    const blocked: Array<Record<string, string>> = [
      { origin: "https://evil.example" },
      { origin: "null" },
      { origin: `https://${HOST}.evil.example` },
      { origin: `https://${HOST}`, "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      {},
    ];
    for (const headers of blocked) {
      expect((await send(headers)).status, JSON.stringify(headers)).toBe(403);
    }
    expect((await send({ origin: "https://evil.example" }, "DELETE")).status).toBe(403);
    expect(passedThrough(await send({ origin: `https://${HOST}`, "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(passedThrough(await send({ origin: `https://${HOST}` }))).toBe(true);
  });
});
