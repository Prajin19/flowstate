# FLOWSTATE for many users: design

Status: **approved 2026-12-24, then simplified the same day at the owner's request: email and password only.**

> **What changed:** there is no email confirmation, password reset or email sending, and no Gmail account or SMTP settings. Sign-up signs you in straight away and says if an address is already taken. Limits use `UsageCounter`, so there is no `RateLimit` table. Where the text below says otherwise, this note wins.

## What and why

Today FLOWSTATE has one password, one deck and one timer. The goal is to let anyone sign up with an email and password and get their own private FLOWSTATE. The reason (my reading, not yet confirmed) is to let other people, including recruiters, actually use the app.

**Goals**

- Anyone can create an account, confirm their email, sign in, and reset a forgotten password.
- Each person sees and changes only their own data.
- Nothing already stored is lost.
- It keeps running on free plans.

**Not included:** teams, shared decks, Google sign-in, payments, an admin page, changing your email address, hosting the type classifier.

**This has failed if** one person can ever see another's data, if existing activities are lost, or if one person can use up the free allowance for everyone.

## What people see

| Page | What it does |
|---|---|
| `/login` | Email and password, with links to sign up and to reset the password |
| `/signup` | Name, email, password (at least 12 characters), link to the privacy page |
| `/verify-email` | "Check your inbox", with a button to send the email again |
| `/forgot-password` | Always says "If that address has an account, we've sent a link" |
| `/reset-password` | Choose a new password. All other devices are signed out |
| `/account` | Name, change password, sign out everywhere, export data, delete account |
| `/privacy` | What is stored, who hosts it, how to delete it |

The deck, timer, player and review pages look the same. A new account starts with an empty deck.

Rules:

- An account can't be used until its email is confirmed.
- Confirmation links last 24 hours and reset links 1 hour. A reset link works once.
- Sign-up, sign-in and reset never reveal whether an email already has an account.
- Sign-in lasts 30 days, as it does now.
- Deleting an account needs the password. It removes everything from the live database immediately; copies in the database host's short restore history expire on their own.

## Approaches considered

**Sign-in**

| Option | Trade-off |
|---|---|
| **Better Auth, a sign-in library (chosen)** | Provides confirmation, reset, sessions and rate limits that are already widely used. Supports the installed Next.js 15, React 18 and Prisma 5. Adds a dependency to keep updated |
| Extend the current login code | No dependency, but we would write and maintain security-critical reset and confirmation flows ourselves |
| A hosted service such as Clerk | Least code, but user accounts live with another company |

The user chose email and password. The library is my choice.

**Keeping data separate**

| Option | Trade-off |
|---|---|
| **Owner on every record, checked in every query (chosen)** | Simple and testable. A forgotten check would be a leak, so the tests below cover every route |
| Database row-level security | A second safety net, but it needs every query wrapped in a transaction and complicates Neon's pooled connections. Can be added later |
| A separate database per user | Strongest separation, but doesn't fit free plans |

## How it works

### Data

- New tables from Better Auth: `User`, `AuthSession`, `Account`, `Verification`, `RateLimit`. Its session table is named `AuthSession` because `Session` already means a focus session.
- `Activity` and `Session` get a required `userId`. A combined foreign key makes the database reject a focus session whose owner differs from its activity's owner.
- `TimerState` and `Profile` use `userId` as their key instead of the fixed id `1`.
- `AchievementUnlock` uses `userId` + achievement id.
- `Subtask` belongs to a user through its activity.
- Deleting a `User` deletes all of the above.
- Indexes begin with `userId`, because every query filters by it.

### Requests

- `requireUser()` checks the session in the database and returns the user, or a 401. Every private page and API route calls it first.
- Every service function takes `userId` as a **required** argument, so leaving it out fails type checking. This includes the raw SQL for analytics, achievements and estimates.
- Someone else's record returns 404, the same as one that doesn't exist.
- The timer lock becomes one row per user, so people never wait for each other.
- Middleware stays locked by default and keeps the check that blocks requests from other websites. It only does a quick cookie check; `requireUser()` makes the real decision.
- If a required setting is missing in production, sign-in is refused. The app never opens up.

### In the browser

- Saved sound, notification and time zone preferences and the cross-window sync channel include the user's id, so two people sharing a computer don't mix.
- Signing out clears the in-memory state and reloads.

### Email

- One `sendEmail()` function using SMTP. Changing provider later only means changing settings.
- Sent after the response, so timing doesn't reveal whether an account exists.
- On a developer's PC without email settings, links are printed in the terminal.

### Limits (starting values)

| What | Limit |
|---|---|
| Sign-in attempts | 5 per 15 minutes per address |
| Sign-ups | 5 per hour per address |
| Confirmation or reset emails | 3 per hour per email address |
| All emails | 300 per day, below Gmail's 500 |
| Changes to data | 120 per minute per user |
| Exports | 20 per hour per user |
| Activities | 500 unarchived per user |
| Checklist items | 50 per activity |

Limits are counted in the database, because serverless instances don't share memory. Unconfirmed accounts are deleted after 7 days, during later sign-ups.

### Type suggestions

Corrections currently feed one shared classifier. Activity titles can be private, so this feedback is off unless `ML_FEEDBACK_ENABLED=true`. Learned time estimates use only that person's history.

## Moving existing data

1. The migration creates a locked placeholder user **only if** there is existing data, and gives that data to it. Nobody can sign in as the placeholder.
2. After the release, the owner signs up normally and confirms their email.
3. The owner runs `npm run data:claim -- --email <their email>`. In one transaction it moves everything to that account and removes the placeholder. It stops without changes if the account is unconfirmed or already has data.

The same steps apply to the local database. The sample-data command (`db:seed`) gets a required `--email`, so samples go to one chosen account.

## Settings

| Add | Remove after the live checks pass |
|---|---|
| `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` | `APP_PASSWORD_HASH` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | `SESSION_SECRET` |

The owner enters these in Vercel. Everyone has to sign in again after the release.

## Tests

- **Two users:** for every API route that takes an id, user A tries to read, change and delete user B's record. Each must return 404 and leave B's data unchanged.
- **Totals:** B's sessions never affect A's analytics, streaks, points, achievements, estimates, review or export.
- **Every route:** the test lists route files automatically, so a new route without a sign-in check fails.
- **Accounts:** confirmation is required, links expire, reset signs out other devices, unknown emails get the same answer, deletion removes everything.
- **Timers:** two users run timers at once without blocking each other.
- **Migration:** from today's database with sample data, comparing record counts and totals before and after the claim.
- All existing tests, lint, type check and build still pass. Destructive tests only use `flowstate_test`.

## Release

1. Build on a `multi-user` branch. `master` and the live site stay as they are.
2. Try it locally in a browser with two accounts.
3. The owner sets up the email sender and adds the new settings in Vercel.
4. Take a `pg_dump` backup of the live database.
5. With the owner's approval, merge and push. That deploys and runs the migration. The live app may show errors for about a minute during this step.
6. The owner signs up and claims the existing data. Then check the live site with two accounts and update the README.

**Undo:** the old code can't use the new tables, so going back means redeploying the old version, restoring the backup and putting the two old settings back. Anything people added after the release would be lost, so the old settings stay in Vercel until the live checks pass.

## Decision for the owner

**Which address sends the emails?**

- **A new, separate Gmail account (recommended to start).** Free and needs no domain. It needs 2-Step Verification and an app password. Every user sees this address, so it shouldn't be a personal one. Some messages may land in spam.
- **A domain you own, with a service such as Resend.** Looks more professional and is less likely to land in spam. The free plan allows 100 emails a day, so the daily cap above would drop to 90.
