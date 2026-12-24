export class AuthRequestError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

const MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match an account.",
  INVALID_PASSWORD: "That password isn't right.",
  PASSWORD_TOO_SHORT: "Use a password of at least 12 characters.",
  PASSWORD_TOO_LONG: "Use a password of up to 200 characters.",
  INVALID_EMAIL: "Enter a valid email address.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "That email already has an account. Sign in instead.",
};

/** Calls the account API and turns its errors into plain messages. */
export async function authRequest(path: string, body: Record<string, unknown> = {}): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AuthRequestError("Could not connect. Check your connection and try again.", "NETWORK");
  }
  if (res.ok) return;

  const data = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
  const code = data?.code ?? String(res.status);
  if (res.status === 429) {
    throw new AuthRequestError("Too many attempts. Please wait a while and try again.", code);
  }
  throw new AuthRequestError(
    MESSAGES[code] ?? data?.message ?? "Something went wrong. Please try again.",
    code
  );
}
