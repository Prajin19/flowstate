import fs from "fs";
import path from "path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthSettings } from "../src/lib/auth-config";
import { safeNextPath } from "../src/lib/safe-path";
import { config as middlewareConfig, middleware } from "../src/middleware";

const HOST = "flowstate.example";
const COOKIE = "__Secure-flowstate.session_token=anything";

function request(pathname: string, init: { method?: string; headers?: Record<string, string> } = {}) {
  return new NextRequest(`https://${HOST}${pathname}`, {
    method: init.method ?? "GET",
    headers: { host: HOST, ...init.headers },
  });
}

const passedThrough = (res: Response) => res.headers.get("x-middleware-next") === "1";

beforeEach(() => vi.stubEnv("NODE_ENV", "production"));
afterEach(() => vi.unstubAllEnvs());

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
      "/signup?next=/",
      "/api/export",
      "",
      null,
    ]) {
      expect(safeNextPath(bad)).toBe("/");
    }
  });
});

describe("account settings", () => {
  it("refuses missing or weak settings in production", () => {
    const secret = "s".repeat(43);
    const cases: Array<[string, string, boolean]> = [
      ["", "", false],
      ["short", "https://flowstate.example", false],
      [secret, "", false],
      [secret, "http://flowstate.example", false],
      [secret, "not a url", false],
      [secret, "https://flowstate.example/", true],
    ];
    for (const [secretValue, url, usable] of cases) {
      vi.stubEnv("BETTER_AUTH_SECRET", secretValue);
      vi.stubEnv("BETTER_AUTH_URL", url);
      expect(getAuthSettings() !== null, `${secretValue} ${url}`).toBe(usable);
    }
    expect(getAuthSettings()?.baseURL).toBe("https://flowstate.example");
  });
});

/** Finds every page and API route on disk, so a newly added one is checked automatically. */
function appFiles(): Array<{ file: string; pathname: string }> {
  const appDir = path.resolve(__dirname, "../src/app");
  return (fs.readdirSync(appDir, { recursive: true }) as string[])
    .map((file) => file.replace(/\\/g, "/"))
    .filter((file) => /(^|\/)(page\.tsx|route\.ts)$/.test(file))
    .map((file) => ({
      file: path.join(appDir, file),
      pathname: `/${file.replace(/\/?(page\.tsx|route\.ts)$/, "").replace(/\[[\w.]+\]/g, "abc")}`,
    }));
}

const PUBLIC = [
  "/login",
  "/signup",
  "/privacy",
  "/api/auth/abc",
  "/api/health",
];

describe("access control", () => {
  it("sends visitors without a session cookie away from everything private", () => {
    const paths = appFiles().map((f) => f.pathname);
    expect(paths).toEqual(
      expect.arrayContaining([...PUBLIC, "/", "/player", "/review", "/account", "/api/export"])
    );
    const matcher = new RegExp(`^${middlewareConfig.matcher[0]}$`);

    for (const pathname of paths) {
      expect(matcher.test(pathname), `${pathname} skips the middleware`).toBe(true);
      const res = middleware(request(pathname));
      if (PUBLIC.includes(pathname)) {
        expect(passedThrough(res), pathname).toBe(true);
      } else if (pathname.startsWith("/api/")) {
        expect(res.status, pathname).toBe(401);
      } else {
        expect(res.status, pathname).toBe(307);
        expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
      }
    }
    expect(passedThrough(middleware(request("/api/state", { headers: { cookie: COOKIE } })))).toBe(true);
  });

  it("makes every private page and route check the session itself", () => {
    for (const { file, pathname } of appFiles()) {
      if (PUBLIC.includes(pathname)) continue;
      const code = fs.readFileSync(file, "utf8");
      if (pathname.startsWith("/api/")) {
        const handlers = code.split(/(?=export async function )/).slice(1);
        expect(handlers.length, pathname).toBeGreaterThan(0);
        for (const handler of handlers) {
          const method = handler.match(/function (\w+)/)![1];
          const guard = method === "GET" ? /await require(User|Exporter)\(\)/ : /await requireWriter\(\)/;
          expect(handler, `${method} ${pathname}`).toMatch(guard);
        }
      } else {
        expect(code, pathname).toMatch(/await requirePageUser\(/);
      }
    }
  });

  it("blocks changes from other websites even when you are signed in", () => {
    const send = (headers: Record<string, string>, method = "POST") =>
      middleware(request("/api/activities", { method, headers: { cookie: COOKIE, ...headers } }));

    const blocked: Array<Record<string, string>> = [
      { origin: "https://evil.example" },
      { origin: "null" },
      { origin: `https://${HOST}.evil.example` },
      { origin: `https://${HOST}`, "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      {},
    ];
    for (const headers of blocked) {
      expect(send(headers).status, JSON.stringify(headers)).toBe(403);
    }
    expect(send({ origin: "https://evil.example" }, "DELETE").status).toBe(403);
    expect(passedThrough(send({ origin: `https://${HOST}`, "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(passedThrough(send({ origin: `https://${HOST}` }))).toBe(true);
  });
});
