import { ACTIVE_USER_HEADER, getActiveUser } from "@/lib/active-user";

function tryParseJson(raw: string): unknown | undefined {
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function formatStatusLabel(status: number, statusText?: string): string {
  const suffix = statusText?.trim() ? ` ${statusText.trim()}` : "";
  return `${status}${suffix}`;
}

export async function parseApiResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
  const rawBody = await res.text();
  const trimmed = rawBody.trim();
  const looksJson =
    contentType.includes("application/json") ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[");

  if (!res.ok) {
    if (looksJson) {
      const parsed = tryParseJson(rawBody);
      if (
        parsed &&
        typeof parsed === "object" &&
        "error" in parsed &&
        typeof (parsed as { error?: unknown }).error === "string" &&
        (parsed as { error: string }).error.trim()
      ) {
        throw new Error((parsed as { error: string }).error);
      }
    }
    throw new Error(`Request failed (${formatStatusLabel(res.status, res.statusText)})`);
  }

  const data = tryParseJson(rawBody);
  if (data === undefined) {
    throw new Error(
      `Invalid response from server (${formatStatusLabel(res.status, res.statusText)})`
    );
  }
  return data as T;
}

export async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const activeUser = getActiveUser();
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(activeUser ? { [ACTIVE_USER_HEADER]: activeUser } : {}),
      ...(init?.headers ?? {}),
    },
  });
  // The login expired, was ended elsewhere, or now belongs to someone else: go back to the login page, then return here.
  if (res.status === 401 && typeof window !== "undefined") {
    const here = `${window.location.pathname}${window.location.search}`;
    window.location.assign(`/login?next=${encodeURIComponent(here)}`);
  }
  return parseApiResponse<T>(res);
}
