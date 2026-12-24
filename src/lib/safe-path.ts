const ACCOUNT_PAGES = new Set(["/login", "/signup"]);

/** Only allows paths on this site, so `/login?next=` can't send you to another website. */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  try {
    const base = "http://flowstate.invalid";
    const url = new URL(next, base);
    if (url.origin !== base || url.pathname.startsWith("//")) return "/";
    if (ACCOUNT_PAGES.has(url.pathname) || url.pathname.startsWith("/api/")) return "/";
    return `${url.pathname}${url.search}`;
  } catch {
    return "/";
  }
}
