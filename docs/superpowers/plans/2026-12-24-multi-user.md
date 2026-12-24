# Multi-user FLOWSTATE Implementation Plan

> Run natively with superpowers:executing-plans. Steps use checkbox syntax for tracking.

**Goal:** Anyone can sign up with email and password and get a private FLOWSTATE.

**Architecture:** Better Auth handles accounts and sessions through Prisma. Every service function takes `userId: string` as a required first argument (after `tx`, where there is one). Pages and routes get it from `requireUser()`.

**Tech Stack:** Next.js 15.5, Prisma 5.22, PostgreSQL 16, better-auth 1.7, nodemailer, Vitest 2.

**Spec:** `docs/superpowers/specs/2026-12-24-multi-user-design.md`

## Global Constraints

- Branch `multi-user`. Nothing is pushed, merged or deployed without the owner's yes. No AI attribution in commits.
- Destructive tests only on `flowstate_test`. The local `flowstate` database isn't migrated without the owner's yes; use a scratch database for browser checks.
- Migrations only, never `prisma db push`, except the existing test-database helper.
- Password 12 to 200 characters. Sign-in lasts 30 days. Confirmation link 24 h, reset link 1 h.
- Someone else's record is a 404. No session is a 401. A limit is a 429.
- Limits: sign-in 5 per 15 min and sign-up 5 per hour per address; 3 emails per hour per recipient, 300 per day in total; 120 changes per minute, 20 exports per hour, 500 unarchived activities per user; 50 checklist items per activity.

## Review Focus

- Email typed with capitals or spaces: treated as the same account.
- A second person signs in on the same browser: no state from the first remains, in any tab.
- The email server is down: sign-up doesn't reveal it or crash, and the email can be sent again.
- A session is revoked while the app is open: the next action goes to sign-in instead of failing silently.
- An account is deleted while its timer runs: everything goes, with no foreign-key error.

---

### Task 1: Data ownership

**Files:** `prisma/schema.prisma`, `prisma/migrations/20261224000000_multi_user/migration.sql`, `tests/migration.integration.test.ts`

**Produces:** models `User`, `AuthSession`, `Account`, `Verification`, `RateLimit`; `userId` on `Activity` and `Session`; `userId` primary key on `TimerState` and `Profile`; `@@id([userId, id])` on `AchievementUnlock`; `LoginAttempt` renamed `UsageCounter`. Placeholder user id: `legacy-owner`.

- [ ] Test: apply the first two migrations to an empty test schema, insert sample data, apply the new one, and expect equal counts and totals, all owned by `legacy-owner`. With no data, expect no users. A focus session whose owner differs from its activity's owner is rejected.
- [ ] Write the migration, run the test, and check `prisma migrate diff` reports no difference.

### Task 2: Accounts and email

**Files:** `src/lib/auth.ts` (Better Auth), `src/lib/auth-client.ts`, `src/lib/safe-path.ts`, `src/lib/email.ts`, `src/lib/current-user.ts`, `src/services/usage-service.ts`, `src/app/api/auth/[...all]/route.ts`, `src/middleware.ts`. Remove the old login route, logout route, `password.ts`, `login-throttle-service.ts` and `scripts/auth-setup.ts`.

**Produces:** `requireUser(): Promise<{ id; name; email }>` (throws `AuthError`, 401), `requireWriter()` (the same plus the change limit), `sendEmail({ to, subject, text }): Promise<void>`, `consumeUsage(key, limit, windowMs, now?): Promise<number | null>` (seconds to wait, or null).

- [ ] Tests against the database: confirmation required; same answer for known and unknown emails; reset works once and ends other sessions; case-insensitive email; limits hold when requests arrive at once; missing settings in production refuse sign-in; a failed email send doesn't fail sign-up.
- [ ] Implement, then run the tests.

### Task 3: Every query belongs to its user

**Files:** all of `src/services/*`, every private route and page, `prisma/seed.ts`, existing tests.

- [ ] `tests/isolation.integration.test.ts`: two users; A gets a 404 from every id-based route for B's records and B's rows are unchanged; B's work never appears in A's state, review, player, estimates, achievements or export; timers run together.
- [ ] A test lists every `route.ts` and expects 401 without a session, calling the handlers directly so middleware can't hide a missing check.
- [ ] Add `userId` throughout. Type check finds missed callers.

### Task 4: Pages and limits

**Files:** `src/app/{login,signup,verify-email,forgot-password,reset-password,account,privacy}/page.tsx`, `src/components/auth/*`, `flowstate-workspace.tsx`, `flowstate-store.ts`, `cross-window-sync.ts`, `goal-dialog.tsx`.

- [ ] Build the pages in the existing card style. Preferences, time zone flag and sync channel include the user id. Signing out does a full page load.
- [ ] Tests: activity and checklist limits; sync messages from another user are ignored; account deletion with a running timer removes everything.

### Task 5: Claim existing data

**Files:** `scripts/claim-data.ts`, `src/services/claim-service.ts`

**Produces:** `claimLegacyData(email: string): Promise<{ activities: number; sessions: number }>`

- [ ] Tests: moves everything and removes the placeholder; refuses an unknown, unconfirmed or non-empty account without changing anything.

### Task 6: Check and document

- [ ] Lint, type check, all tests, build.
- [ ] In a browser with two accounts on a scratch database: sign up, confirm, reset, delete, and use both at once.
- [ ] Update `README.md`, `.env.example` and CI settings.

## Changed after approval

The owner asked for email and password only. Email confirmation, reset and SMTP were removed; see the note at the top of the spec. There is no `RateLimit` table: limits use hashed keys in `UsageCounter`.
