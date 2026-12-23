import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  getAuthConfig,
  isLoginOptional,
  safeNextPath,
  verifySessionToken,
} from "@/lib/auth";
import { isLoopbackHost, isTrustedRequest } from "@/lib/request-origin";

/** Everything not listed here needs a login, so new pages and routes are locked by default. */
const PUBLIC_PATHS = new Set([
  "/login",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/health",
  "/manifest.webmanifest",
  "/sw.js",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
]);

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (!isTrustedRequest(req.method, req.headers)) {
    return NextResponse.json(
      { error: "This request did not come from FLOWSTATE." },
      { status: 403 }
    );
  }

  if (isLoginOptional()) {
    return isLoopbackHost(req.headers.get("host"))
      ? NextResponse.next()
      : NextResponse.json(
          { error: "Set up a login before opening FLOWSTATE from another device." },
          { status: 403 }
        );
  }

  const config = getAuthConfig();
  const signedIn =
    config !== null &&
    (await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, config));

  if (signedIn && pathname === "/login") {
    return NextResponse.redirect(
      new URL(safeNextPath(req.nextUrl.searchParams.get("next")), req.url)
    );
  }
  if (signedIn || PUBLIC_PATHS.has(pathname)) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }

  const loginUrl = new URL("/login", req.url);
  const next = safeNextPath(`${pathname}${search}`);
  if (next !== "/") loginUrl.searchParams.set("next", next);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Build files contain no personal data, and the login page needs them.
  matcher: ["/((?!_next/static/).*)"],
};
