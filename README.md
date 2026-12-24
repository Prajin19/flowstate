<p align="center">
  <img src="docs/readme/hero.svg" width="100%" alt="FLOWSTATE: a deck of activity cards. The top card slides to the back and the next one takes its place.">
</p>

<p align="center">
  <a href="https://github.com/Prajin19/flowstate/actions/workflows/ci.yml"><img src="https://github.com/Prajin19/flowstate/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

<p align="center">
  <strong>Live at <a href="https://flowstate-navy-six.vercel.app">flowstate-navy-six.vercel.app</a></strong> (create a free account to try it)
</p>

<p align="center">
  <a href="#deal-yourself-in">Run it</a> ·
  <a href="#the-deck-feature-by-feature">Features</a> ·
  <a href="#how-to-play-a-day">User guide</a> ·
  <a href="#under-the-deck">Architecture</a> ·
  <a href="#why-it-stands-out">Why it stands out</a> ·
  <a href="#put-it-online-vercel--neon">Deploy</a>
</p>

A to-do list shows you everything at once and leaves you to choose. FLOWSTATE deals you **one card**. Work on it for a block of time, then finish it or slide it to the back of the deck. Every minute is logged, so by the end of the week you know where your time went.

It is a full-stack web app for **many people**. Sign up with an email and password, and you get your own private deck, timer, streaks and history. The recording and screenshots below are the real app with sample data.

<p align="center">
  <img src="docs/readme/demo.webp" width="100%" alt="Screen recording: cards rotate to the back of the deck, Smart Rotate picks the next one, and a focus session starts.">
</p>

## The deck, feature by feature

### The focus stage

<img src="docs/readme/dashboard.webp" width="100%" alt="Workspace with the current activity on top of a card deck, a running timer, a checklist and the queue beside it.">

The top card holds everything you need for the task in hand: its timer, checklist, deadline and total logged time. The cards behind it are your real queue, so the deck gets thicker as you add work.

- **Rotate Next** sends the card to the back. **Smart Rotate** also picks what comes up next.
- Blocks can run from 1 to 240 minutes, with 15, 25, 45 and 60 minute shortcuts.
- The timer keeps counting if you refresh, close the tab or restart the browser.

### The queue

<img src="docs/readme/queue.webp" width="430" align="right" alt="Activity rotation queue with five activities and Queue, Paused and Completed tabs.">

Reorder, pause, edit or remove any card. Removing one keeps its history.

Each activity has a type, tag, priority, target length, optional deadline and checklist.

**Habits** repeat daily or on the weekdays you choose. Complete one and it leaves the deck, then returns on its next scheduled day. A streak only breaks when you miss a day that was actually scheduled.

**Smart Balance** reorders the whole deck using the same rules as Smart Rotate.

<br clear="both">

### Smart Rotate

<img src="docs/readme/smart-rotate.svg" width="100%" alt="Smart Rotate compares deadline, then priority, then time since last worked on, then balances activity types.">

The first three rules are tie-breakers, applied in order. The last one stops you getting three heavy tasks in a row.

### Type suggestions

| It's confident | It asks you |
|---|---|
| <img src="docs/readme/ml-sure.webp" alt="Watch a movie with friends, predicted as Entertainment with 96% confidence."> | <img src="docs/readme/ml-unsure.webp" alt="Go for a swim before lunch, low confidence at 44 percent, asking for confirmation."> |

Type a title and a small model running on your own machine suggests Productive, Restorative, Essential or Entertainment. When it isn't sure, it says so and asks you to confirm. Your corrections are saved and used the next time you retrain it.

### Notes and breaks

<img src="docs/readme/note.webp" width="100%" alt="Prompt after a block: What did you get done?">

When a block ends, you get one question: *what did you get done?* The answers appear in your weekly review.

<img src="docs/readme/break.webp" width="100%" alt="Suggestion to take a five minute restorative break after a productive block.">

After 25 minutes of productive work in one block, or 45 minutes across several, the app offers a break and can bring a restorative card to the top.

### Progress

| Balance ring | 12-week consistency |
|---|---|
| <img src="docs/readme/balance.webp" alt="Ring chart of today's minutes split by activity type."> | <img src="docs/readme/heatmap.webp" alt="Heatmap of daily focus over 84 days."> |
| Today's minutes by type, with a plain verdict such as "Balanced flow" or "Needs recovery". | Focus intensity for each of the last 84 days. |

<img src="docs/readme/milestones.webp" width="430" align="right" alt="Milestones list with unlocked and locked achievements.">

**XP:** 2 points per focused minute, plus 25 to 35 for completing a card, depending on priority.

**Levels:** each one takes more XP than the last. Level 2 needs 100 XP, level 3 needs 400 and level 10 needs 8,100.

**Milestones:** nine of them, from your first session to a 100-day streak. Once unlocked, they stay unlocked.

**Daily goal:** set your own target in minutes.

<br clear="both">

### Weekly review

<img src="docs/readme/review.webp" width="100%" alt="Weekly review with best hours, most-rotated tasks and estimated versus actual time.">

- **Best hours:** when you focus most, in your time zone.
- **Most-rotated tasks:** the cards you keep sending to the back.
- **Estimate vs. actual:** where your planning is off. The app learns typical lengths per tag and suggests them for new cards.
- **Export:** download your data as CSV or JSON.

### Mini player, phone and accounts

| Mini player | Phone | Your own account |
|---|---|---|
| <img src="docs/readme/player.webp" width="330" alt="Small player window with timer, pause, rotate and done buttons."> | <img src="docs/readme/mobile.webp" width="200" alt="FLOWSTATE on a phone screen."> | <img src="docs/readme/login.webp" width="330" alt="Sign-up page with name, email and password fields."> |
| A small window to keep beside your work. It can be installed as a desktop app. | The same deck on a small screen. | Email and password only. Change your password, export your data, sign out everywhere or delete the account at any time. |

## Deal yourself in

You need [Node.js](https://nodejs.org) 20.9 or newer and [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```powershell
git clone https://github.com/Prajin19/flowstate.git
cd flowstate
Copy-Item .env.example .env
npm install
docker compose up -d --wait
npm run db:migrate
npm run dev
```

Open http://localhost:3000 and create an account. In development the app only accepts connections from your own PC.

To fill an empty account with sample activities:

```powershell
npm run db:seed -- --email you@example.com
```

Type suggestions are optional too. To turn them on, follow [`ml-classifier/README.md`](ml-classifier/README.md). Without them you choose the type yourself.

## How to play a day

1. **Build the deck.** Choose **New Activity**, type a title, then check the suggested type. Set a priority and a target length.
2. **Play the top card.** Press <kbd>Space</kbd> to start the timer.
3. **Stuck or done for now?** Press <kbd>N</kbd> to send it to the back. The time you worked is still logged.
4. **Finished for good?** Press <kbd>C</kbd> to complete it and collect the XP.
5. **Leave a note** when the block ends. One line is enough.
6. **Take the break** when it's offered.
7. **Read the weekly review** once a week. If one card keeps rotating, split it up or drop it.

| Key | Action |
|---|---|
| <kbd>Space</kbd> | Start or pause |
| <kbd>N</kbd> | Rotate to the next card |
| <kbd>C</kbd> | Complete the current card |

## Under the deck

<img src="docs/readme/stack.svg" width="100%" alt="The tech stack as a deck of five cards: Interface, API, Data, Model and Delivery.">

### Architecture

<img src="docs/readme/architecture.svg" width="100%" alt="Browser, Next.js server, PostgreSQL and an optional FastAPI classifier, with requests flowing between them.">

The timer, queue, streak and XP rules are plain functions with no database or browser code in them, which keeps them easy to test. Services wrap those rules in database transactions, and API routes stay thin.

### Life of a timer

The server stores *when* the timer started, not a countdown. The time left is always worked out from that, so nothing drifts and nothing is lost on refresh.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> IDLE
    IDLE --> RUNNING: start
    RUNNING --> PAUSED: pause, time saved
    PAUSED --> RUNNING: resume
    RUNNING --> IDLE: finish, log or rotate
    PAUSED --> IDLE: finish or reset
```

### Two windows, one finished block

If the workspace and the mini player both see the timer hit zero, both try to save it. Only one may win, or you'd get double XP.

```mermaid
sequenceDiagram
    participant W as Workspace
    participant M as Mini player
    participant S as Timer service
    participant D as PostgreSQL
    W->>S: complete
    M->>S: complete
    S->>D: lock the timer row (workspace)
    Note over S,D: The mini player's request waits
    S->>D: claim the block, save session, minutes and XP
    D-->>W: saved, +90 XP
    S->>D: lock the timer row (mini player)
    D-->>M: already saved, nothing added
```

### Data model

```mermaid
erDiagram
    User ||--o{ Activity : "owns"
    User ||--o| TimerState : "has one"
    User ||--o| Profile : "has one"
    User ||--o{ AchievementUnlock : "earns"
    User ||--o{ AuthSession : "is signed in on"
    User ||--o{ Account : "signs in with"
    Activity ||--o{ Session : "logs time in"
    Activity ||--o{ Subtask : "has steps"
    Activity |o--o{ TimerState : "is timed by"
    User {
        string id PK
        string email UK
        string name
    }
    AuthSession {
        string id PK
        string userId FK
        datetime expiresAt
    }
    Account {
        string id PK
        string userId FK
        string password "hashed"
    }
    Activity {
        string id PK
        string userId FK
        string title
        enum type
        int priority
        int position
        enum status
        enum recurrence
        int habitStreak
    }
    Session {
        string id PK
        string userId FK
        string activityId FK
        datetime startedAt
        int durationMs
        string note
    }
    Subtask {
        string id PK
        string activityId FK
        string title
        boolean completed
    }
    TimerState {
        string userId PK
        string activityId FK
        enum status
        datetime startedAt
        int version
    }
    Profile {
        string userId PK
        int xp
        int dailyGoal
        string timezone
    }
    AchievementUnlock {
        string userId PK
        string id PK
        string unlockedDay
    }
    UsageCounter {
        string key PK "keyed hash"
        int count
        datetime windowStart
    }
```

### How the model learns

```mermaid
flowchart LR
    A[Activity title] --> B[TF-IDF on words<br/>and character groups]
    B --> C[Logistic regression]
    C --> D{Confident, and<br/>clearly ahead?}
    D -- yes --> E[Suggest the type]
    D -- no --> F[Ask you to confirm]
    E --> G[You accept or correct it]
    F --> G
    G --> H[(Feedback file)]
    H -- when you retrain --> C
```

It trains on 320 short example titles, 80 per type. Accuracy is **89.7%** in 5-fold cross-validation and 92.2% on a 64-title holdout. The dataset is small, so treat those as a guide rather than a promise.

## Why it stands out

| Problem | What FLOWSTATE does |
|---|---|
| Timers drift, or die on refresh | Stores timestamps on the server and works out the time left. A tab left open overnight logs the block's real end time. |
| Two open windows save a block twice | A row lock plus a compare-and-swap update lets exactly one request record the session and XP. |
| Dashboard numbers disagree mid-update | The workspace loads from one repeatable-read snapshot. |
| Windows show different things | Windows in the same browser update each other instantly through versioned `BroadcastChannel` messages. |
| "Today" is wrong outside UTC | Streaks, habits and reviews use your own time zone. |
| An ML service goes down | Requests stop after 1.5 seconds and you can still add activities. |
| A model that guesses confidently | Low-confidence and close-call predictions are flagged for you to check. |
| Private data in a shared app | Every query is limited to the signed-in person, and the database itself rejects a focus session whose owner doesn't match its activity. Someone else's record looks the same as a missing one. |
| Two people sharing a browser | An open tab stays tied to whoever opened it, and reloads if someone else signs in. |

<details>
<summary><b>Security details</b></summary>

- Accounts use [Better Auth](https://www.better-auth.com). Passwords are stored only as salted scrypt hashes.
- Sessions last 30 days, are checked in the database on every request, and can be ended on every device.
- Everything is locked unless explicitly made public. A test finds every page and route on disk and fails if one skips the sign-in check.
- Each network address gets 5 sign-in tries per 15 minutes and 5 sign-ups per hour. Addresses are stored only as keyed hashes.
- Each person can make 120 changes a minute and 20 exports an hour, and keep 500 activities, so nobody can use up the shared hosting.
- Emails are not confirmed and a forgotten password cannot be reset. The app never sends email.
- Requests that change data are rejected if they come from another site.
- If the account settings are missing, the hosted app stays locked instead of opening up.

</details>

### In numbers

| What | How much |
|---|---|
| Automated tests | 122 for the app, 3 for the classifier |
| API routes | 14 |
| Database tables | 11 |
| TypeScript in `src` | about 12,400 lines, plus 4,400 lines of tests |
| Checks on every push | lint, types, tests against real PostgreSQL, production build |

## Project map

```text
src/app/          pages and API routes
src/components/   card deck, queue, mini player, dashboards
src/services/     timer, queue, review and analytics
src/lib/          habits, time zones, accounts, scheduling helpers
src/stores/       client state
prisma/           schema, migrations and sample data
ml-classifier/    FastAPI service, training data and model
tests/            unit and PostgreSQL integration tests
```

## Working on it

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

The database tests create and use a separate `flowstate_test` database, and are skipped if PostgreSQL isn't running.

To change the database, edit `prisma/schema.prisma`, then create a migration and commit it:

```powershell
npm run db:migrate:new -- --name describe_the_change
```

Don't use `prisma db push` on a database whose data you want to keep.

## Put it online (Vercel + Neon)

1. Create a Neon project and copy both connection strings: **pooled** and **direct**.
2. Create a secret for sign-in and keep it private:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```

3. Push this repo to GitHub and import it in Vercel.
4. In Vercel, add these variables for **Production** only:

   | Name | Value |
   |---|---|
   | `DATABASE_URL` | Neon's pooled connection string |
   | `DIRECT_URL` | Neon's direct connection string |
   | `BETTER_AUTH_SECRET` | the secret from step 2 |
   | `BETTER_AUTH_URL` | your site's address, such as `https://your-app.vercel.app` |

5. In Vercel's function settings, choose the region closest to your Neon database.
6. Deploy. Each production deploy applies new migrations before building.

Without the two `BETTER_AUTH` settings, nobody can sign in. Replacing the secret signs everyone out.

**Upgrading from the single-user version:** your existing data is kept, but belongs to nobody until you claim it. Create your account in the app first, then run this with `DATABASE_URL` pointing at that database. The account must still be empty:

```powershell
npm run data:claim -- --email you@example.com
```

**Monitoring:** `/api/health` is public and only reports whether the database is reachable.

**Backups:** Neon's free plan only lets you go back a few hours. Use `pg_dump` with the direct connection string now and then to back up everyone's data. Each person can also export their own.
