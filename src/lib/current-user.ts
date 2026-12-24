import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ACTIVE_USER_HEADER } from "@/lib/active-user";
import { getAuth } from "@/lib/auth";
import { AuthError, LimitError } from "@/lib/errors";
import { CHANGES_PER_USER, EXPORTS_PER_USER, type UsageLimit } from "@/lib/limits";
import { consumeUsage } from "@/services/usage-service";

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await getAuth()?.api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, name, email } = session.user;
  return { id, name, email };
}

/** For API routes. Every private route must call this, `requireWriter` or `requireExporter` first. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError();
  // A tab can still show one person after another signs in. Don't let it act on the new account.
  const pageOwner = (await headers()).get(ACTIVE_USER_HEADER);
  if (pageOwner && pageOwner !== user.id) throw new AuthError();
  return user;
}

async function requireWithin(scope: string, limit: UsageLimit): Promise<CurrentUser> {
  const user = await requireUser();
  const waitSeconds = await consumeUsage(scope, user.id, limit);
  if (waitSeconds !== null) throw new LimitError(waitSeconds);
  return user;
}

/** For API routes that change something. */
export const requireWriter = () => requireWithin("change", CHANGES_PER_USER);
export const requireExporter = () => requireWithin("export", EXPORTS_PER_USER);

/** For pages: sends visitors to sign in and back again. */
export async function requirePageUser(path: string): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(path === "/" ? "/login" : `/login?next=${encodeURIComponent(path)}`);
  return user;
}
