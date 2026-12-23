const SUPPORTED_TIME_ZONES: Set<string> = new Set([
  ...(typeof Intl.supportedValuesOf === "function"
    ? Intl.supportedValuesOf("timeZone")
    : []),
  "UTC",
]);

const RESOLVED_TIME_ZONE_CACHE = new Map<string, string | null>();
const ISO_DATE_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

/**
 * Resolves an IANA time zone to its canonical `Intl.DateTimeFormat` identifier,
 * accepting only zones whose resolved name appears in `Intl.supportedValuesOf("timeZone")`
 * (plus `"UTC"`). This rejects numeric offsets (e.g. `"+05:30"`) and ensures aliases
 * like `"IST"` or `"Asia/Kolkata"` store `"Asia/Calcutta"` so JS and PostgreSQL agree.
 */
export function resolveValidTimeZone(tz: string): string | null {
  if (!tz || typeof tz !== "string") return null;
  const trimmed = tz.trim();
  if (!trimmed) return null;

  if (RESOLVED_TIME_ZONE_CACHE.has(trimmed)) {
    return RESOLVED_TIME_ZONE_CACHE.get(trimmed) ?? null;
  }

  let result: string | null = null;
  try {
    const resolved = new Intl.DateTimeFormat("en-US", {
      timeZone: trimmed,
    }).resolvedOptions().timeZone;
    result = SUPPORTED_TIME_ZONES.has(resolved) ? resolved : null;
  } catch {
    result = null;
  }

  if (RESOLVED_TIME_ZONE_CACHE.size < 512) {
    RESOLVED_TIME_ZONE_CACHE.set(trimmed, result);
  }
  return result;
}

export function isValidTimeZone(tz: string): boolean {
  return resolveValidTimeZone(tz) !== null;
}

export function normalizeTimeZone(tz?: string | null): string {
  if (!tz) return "UTC";
  return resolveValidTimeZone(tz) ?? "UTC";
}

function getIsoDateFormatter(safeTz: string): Intl.DateTimeFormat {
  let formatter = ISO_DATE_FORMATTER_CACHE.get(safeTz);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    ISO_DATE_FORMATTER_CACHE.set(safeTz, formatter);
  }
  return formatter;
}

export function isoDateInTimeZone(date: Date, timeZone = "UTC"): string {
  const safeTz = normalizeTimeZone(timeZone);
  const parts = getIsoDateFormatter(safeTz).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function isoDateUTC(date: Date): string {
  return isoDateInTimeZone(date, "UTC");
}
