const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * True when a data-changing request comes from this site's own pages. Browsers always attach
 * `Origin` or `Sec-Fetch-Site` to these requests and pages can't forge them, so a request with
 * neither is refused too.
 */
export function isTrustedRequest(method: string, headers: Headers): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;

  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin") return false;

  const origin = headers.get("origin");
  if (!origin) return fetchSite === "same-origin";

  try {
    return new URL(origin).host === headers.get("host");
  } catch {
    return false;
  }
}

/** Matches localhost names only, which stops DNS-rebinding when the app runs without a login. */
export function isLoopbackHost(host: string | null): boolean {
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host ?? "");
}
