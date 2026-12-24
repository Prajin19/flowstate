import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { prismaAdapter } from "better-auth/adapters/prisma";
import {
  AUTH_COOKIE_PREFIX,
  MAX_NAME_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  getAuthSettings,
  type AuthSettings,
} from "@/lib/auth-config";
import { prisma } from "@/lib/prisma";
import { consumeUsage, deleteOldCounters } from "@/services/usage-service";

const HOUR_S = 60 * 60;
const DAY_S = 24 * HOUR_S;

function checkedName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > MAX_NAME_LENGTH) {
    throw new APIError("BAD_REQUEST", {
      message: `Enter a name of up to ${MAX_NAME_LENGTH} characters.`,
    });
  }
  return name;
}

function createAuth({ secret, baseURL }: AuthSettings) {
  const isDev = process.env.NODE_ENV === "development";
  const passwordRule = { window: 15 * 60, max: 5 };

  return betterAuth({
    appName: "FLOWSTATE",
    secret,
    baseURL,
    trustedOrigins: isDev ? ["http://localhost:3000", "http://127.0.0.1:3000"] : [],
    telemetry: { enabled: false },
    database: prismaAdapter(prisma, { provider: "postgresql", transaction: true }),
    session: { modelName: "authSession", expiresIn: 30 * DAY_S, updateAge: DAY_S },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
    },
    user: { deleteUser: { enabled: true } },
    databaseHooks: {
      // The app has no profile pictures, so a request can't store one.
      user: {
        create: { before: async (user) => ({ data: { ...user, image: null } }) },
        update: { before: async (changes) => ({ data: { ...changes, image: null } }) },
      },
      // Addresses are only used, hashed, for the limits below.
      session: { create: { before: async (session) => ({ data: { ...session, ipAddress: "" } }) } },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const name = checkedName(ctx.body?.name);
          await deleteOldCounters();
          return { context: { body: { ...ctx.body, name } } };
        }
        if (ctx.path === "/update-user") {
          return { context: { body: { name: checkedName(ctx.body?.name) } } };
        }
        // Better Auth skips the password for people who signed in recently.
        if (ctx.path === "/delete-user" && !ctx.body?.password) {
          throw new APIError("BAD_REQUEST", { message: "Enter your password." });
        }
      }),
    },
    rateLimit: {
      enabled: !isDev,
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": passwordRule,
        "/change-password": passwordRule,
        "/delete-user": passwordRule,
        "/sign-up/email": { window: HOUR_S, max: 5 },
      },
      customStorage: {
        consume: async (key, rule) => {
          const retryAfter = await consumeUsage("auth", key, {
            max: rule.max,
            windowMs: rule.window * 1000,
          });
          return { allowed: retryAfter === null, retryAfter };
        },
      },
    },
    advanced: { cookiePrefix: AUTH_COOKIE_PREFIX },
  });
}

let cached: { key: string; auth: ReturnType<typeof createAuth> } | null = null;

/** Returns null when the app hasn't been set up, so callers must refuse access. */
export function getAuth() {
  const settings = getAuthSettings();
  if (!settings) return null;
  const key = `${settings.baseURL}\n${settings.secret}`;
  if (cached?.key !== key) cached = { key, auth: createAuth(settings) };
  return cached.auth;
}
