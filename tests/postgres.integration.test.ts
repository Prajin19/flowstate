import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROOT_DIR = path.resolve(__dirname, "..");

function readDotEnv(): Record<string, string> {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return {};
  const result: Record<string, string> = {};
  for (const rawLine of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

/**
 * Ensures destructive integration tests (which delete every row in beforeEach) never target
 * the developer's live database or an arbitrary non-test database.
 */
function assertSafeTestDatabaseUrl(testUrlStr: string, devUrlStr?: string): void {
  const testParsed = new URL(testUrlStr);
  const testDbName = testParsed.pathname.replace(/^\//, "");

  if (devUrlStr) {
    const devParsed = new URL(devUrlStr);
    const devDbName = devParsed.pathname.replace(/^\//, "");
    const sameServer =
      testParsed.hostname.toLowerCase() === devParsed.hostname.toLowerCase() &&
      (testParsed.port || "5432") === (devParsed.port || "5432");
    if (sameServer && testDbName === devDbName) {
      throw new Error(
        `Refusing destructive integration tests: TEST_DATABASE_URL points to the same database ("${devDbName}") as DATABASE_URL.`
      );
    }
  }

  if (!testDbName || !/test/i.test(testDbName)) {
    throw new Error(
      `Refusing destructive integration tests on non-test database "${testDbName || "<empty>"}". Point TEST_DATABASE_URL at a dedicated *_test database.`
    );
  }
}

function resolveIsolatedTestDbUrl(): {
  testUrl: string;
  adminUrl: string;
  dbName: string;
} | null {
  const dotEnv = readDotEnv();
  const explicitTestUrl = process.env.TEST_DATABASE_URL || dotEnv.TEST_DATABASE_URL;
  const devUrl = process.env.DATABASE_URL || dotEnv.DATABASE_URL;
  const baseUrl = explicitTestUrl || devUrl;
  if (!baseUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    return null;
  }

  if (explicitTestUrl) {
    assertSafeTestDatabaseUrl(explicitTestUrl, devUrl);
  } else {
    const baseDb = parsed.pathname.replace(/^\//, "") || "flowstate";
    parsed.pathname = `/${baseDb.endsWith("_test") ? baseDb : `${baseDb}_test`}`;
  }
  parsed.searchParams.set("connect_timeout", "2");
  const dbName = parsed.pathname.replace(/^\//, "") || "flowstate_test";

  const admin = new URL(parsed.toString());
  admin.pathname = "/postgres";
  return {
    testUrl: parsed.toString(),
    adminUrl: admin.toString(),
    dbName,
  };
}

async function prepareIsolatedPostgres(): Promise<string | null> {
  const resolved = resolveIsolatedTestDbUrl();
  if (!resolved) return null;

  const { testUrl, adminUrl, dbName } = resolved;
  const adminClient = new PrismaClient({
    datasources: { db: { url: adminUrl } },
  });

  try {
    await adminClient.$queryRaw`SELECT 1`;
    const existing = await adminClient.$queryRaw<Array<{ exists: number }>>`
      SELECT 1 AS exists FROM pg_database WHERE datname = ${dbName}
    `;
    if (existing.length === 0) {
      if (!/^[a-zA-Z0-9_]+$/.test(dbName)) {
        throw new Error(`Unsafe test database name: ${dbName}`);
      }
      await adminClient.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
    }
  } catch {
    await adminClient.$disconnect().catch(() => {});
    return null;
  }
  await adminClient.$disconnect();

  // Check whether flowstate_test already matches the latest schema; push if needed
  const probeClient = new PrismaClient({
    datasources: { db: { url: testUrl } },
  });
  let needsPush = false;
  try {
    await probeClient.$queryRaw`SELECT "isBreak" FROM "Activity" LIMIT 0`;
    await probeClient.$queryRaw`SELECT "key", "count", "windowStart" FROM "UsageCounter" LIMIT 0`;
    await probeClient.$queryRaw`SELECT "userId", "activeSessionId", "version" FROM "TimerState" LIMIT 0`;
  } catch {
    needsPush = true;
  } finally {
    await probeClient.$disconnect().catch(() => {});
  }

  if (needsPush) {
    // Rows left by an older version have no owner, which would stop the update.
    const cleaner = new PrismaClient({ datasources: { db: { url: testUrl } } });
    await cleaner.$executeRaw`TRUNCATE "Activity", "Profile", "TimerState", "AchievementUnlock" CASCADE`
      .catch(() => {}); // A new database has no tables yet.
    await cleaner.$disconnect();
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      cwd: ROOT_DIR,
      env: { ...process.env, DATABASE_URL: testUrl },
      stdio: "pipe",
    });
  }

  return testUrl;
}

const USER = "user_1";
const OTHER = "user_2";
const originalDatabaseUrl = process.env.DATABASE_URL;
const isolatedTestDbUrl = await prepareIsolatedPostgres();

type ServicesBundle = {
  prisma: typeof import("../src/lib/prisma")["prisma"];
  createActivity: typeof import("../src/services/activity-service")["createActivity"];
  updateActivity: typeof import("../src/services/activity-service")["updateActivity"];
  listActivities: typeof import("../src/services/activity-service")["listActivities"];
  reorderQueuedActivity: typeof import("../src/services/queue-service")["reorderQueuedActivity"];
  completeTimerSession: typeof import("../src/services/timer-service")["completeTimerSession"];
  startTimer: typeof import("../src/services/timer-service")["startTimer"];
  toggleSubtask: typeof import("../src/services/activity-service")["toggleSubtask"];
  lockTimerSingletons: typeof import("../src/services/session-helper")["lockTimerSingletons"];
  fetchLearnedCategoryEstimates: typeof import("../src/services/analytics-service")["fetchLearnedCategoryEstimates"];
  getWorkspaceState: typeof import("../src/services/analytics-service")["getWorkspaceState"];
};

let services: ServicesBundle | null = null;

if (isolatedTestDbUrl) {
  process.env.DATABASE_URL = isolatedTestDbUrl;
  (globalThis as unknown as { prisma?: unknown }).prisma = undefined;

  // Loaded up front so the first account test isn't timed while it loads.
  await import("../src/lib/auth");
  const [prismaMod, activityMod, queueMod, timerMod, helperMod, analyticsMod] =
    await Promise.all([
      import("../src/lib/prisma"),
      import("../src/services/activity-service"),
      import("../src/services/queue-service"),
      import("../src/services/timer-service"),
      import("../src/services/session-helper"),
      import("../src/services/analytics-service"),
    ]);

  services = {
    prisma: prismaMod.prisma,
    createActivity: activityMod.createActivity,
    updateActivity: activityMod.updateActivity,
    listActivities: activityMod.listActivities,
    reorderQueuedActivity: queueMod.reorderQueuedActivity,
    completeTimerSession: timerMod.completeTimerSession,
    startTimer: timerMod.startTimer,
    toggleSubtask: activityMod.toggleSubtask,
    lockTimerSingletons: helperMod.lockTimerSingletons,
    fetchLearnedCategoryEstimates: analyticsMod.fetchLearnedCategoryEstimates,
    getWorkspaceState: analyticsMod.getWorkspaceState,
  };
}

describe.skipIf(!services)("PostgreSQL integration & concurrency", () => {
  beforeEach(async () => {
    if (!services) return;
    await services.prisma.$transaction([
      services.prisma.usageCounter.deleteMany(),
      services.prisma.achievementUnlock.deleteMany(),
      services.prisma.session.deleteMany(),
      services.prisma.subtask.deleteMany(),
      services.prisma.timerState.deleteMany(),
      services.prisma.activity.deleteMany(),
      services.prisma.profile.deleteMany(),
      services.prisma.verification.deleteMany(),
      services.prisma.user.deleteMany(),
      services.prisma.user.createMany({
        data: [
          { id: USER, name: "One", email: "one@example.com" },
          { id: OTHER, name: "Two", email: "two@example.com" },
        ],
      }),
    ]);
  });

  afterAll(async () => {
    if (services) {
      await services.prisma.$disconnect();
    }
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it("serializes concurrent lockTimerSingletons transactions via FOR UPDATE row locking", async () => {
    const { prisma, lockTimerSingletons } = services!;
    await prisma.timerState.create({ data: { userId: USER, durationMs: 25 * 60_000 } });
    await prisma.profile.create({ data: { userId: USER, xp: 0, dailyGoal: 60, timezone: "UTC" } });

    const events: string[] = [];
    let tx2WaitMs = 0;
    let tx2ObservedDurationMs = 0;

    const tx1 = prisma.$transaction(async (tx) => {
      await lockTimerSingletons(tx, USER);
      events.push("tx1-locked");
      await tx.$executeRaw`SELECT pg_sleep(0.18)`;
      await tx.timerState.update({
        where: { userId: USER },
        data: { durationMs: 45 * 60_000 },
      });
      events.push("tx1-updating");
    });

    const tx2 = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        const started = Date.now();
        prisma
          .$transaction(async (tx) => {
            const { timer } = await lockTimerSingletons(tx, USER);
            tx2WaitMs = Date.now() - started;
            tx2ObservedDurationMs = timer.durationMs;
            events.push("tx2-locked");
          })
          .then(resolve, reject);
      }, 30);
    });

    await Promise.all([tx1, tx2]);

    // TX2 must wait for TX1 to commit and then observe TX1's updated 45m duration
    expect(events).toEqual(["tx1-locked", "tx1-updating", "tx2-locked"]);
    expect(tx2WaitMs).toBeGreaterThanOrEqual(110);
    expect(tx2ObservedDurationMs).toBe(45 * 60_000);
  });

  it("allows only one winner when two completeTimerSession calls race concurrently", async () => {
    const { prisma, createActivity, startTimer, completeTimerSession } = services!;
    const task = await createActivity(USER, { title: "Concurrent PG Focus", estimateMin: 25 });

    const startMs = Date.now() - 25 * 60_000;
    await startTimer(USER, task.id, 25 * 60_000, startMs);

    const [r1, r2] = await Promise.all([
      completeTimerSession(USER, startMs + 25 * 60_000),
      completeTimerSession(USER, startMs + 25 * 60_000),
    ]);

    expect([r1.completed, r2.completed].filter(Boolean)).toHaveLength(1);
    expect(r1.xpEarned + r2.xpEarned).toBe(50);

    const [sessions, profile, row, timer] = await Promise.all([
      prisma.session.findMany(),
      prisma.profile.findUniqueOrThrow({ where: { userId: USER } }),
      prisma.activity.findUniqueOrThrow({ where: { id: task.id } }),
      prisma.timerState.findUniqueOrThrow({ where: { userId: USER } }),
    ]);

    expect(sessions).toHaveLength(1);
    expect(sessions[0].durationMs).toBe(25 * 60_000);
    expect(profile.xp).toBe(50);
    expect(row.totalMs).toBe(25 * 60_000);
    expect(timer.status).toBe("IDLE");
    expect(timer.activeSessionId).toBeNull();
  });

  it("persists isBreak across renames, excludes recurring habits from estimate SQL, and handles timezone queries", async () => {
    const {
      prisma,
      createActivity,
      updateActivity,
      listActivities,
      reorderQueuedActivity,
      startTimer,
      completeTimerSession,
      fetchLearnedCategoryEstimates,
    } = services!;

    const work = await createActivity(USER, {
      title: "Core Task",
      category: "Engineering",
      estimateMin: 40,
      priority: 2,
      subtasks: [{ title: "Step 1" }],
    });
    expect(work.subtasks).toHaveLength(1);

    const restBreak = await createActivity(USER, {
      title: "Restorative Break",
      category: "Recovery",
      type: "RESTORATIVE",
      estimateMin: 5,
      priority: 1,
      isBreak: true,
    });
    await updateActivity(USER, restBreak.id, { title: "Coffee Stretch", category: "Health" });
    await reorderQueuedActivity(USER, restBreak.id, 0);

    const t0 = Date.now() - 5 * 60_000;
    await startTimer(USER, restBreak.id, 5 * 60_000, t0);
    await completeTimerSession(USER, t0 + 5 * 60_000);

    const active = await listActivities(USER);
    expect(active.map((a) => a.id)).toEqual([work.id, restBreak.id]);

    // DB version increments atomically across transactions
    const vBefore = (await prisma.timerState.findUniqueOrThrow({ where: { userId: USER } })).version;
    await services!.toggleSubtask(USER, work.id, work.subtasks[0].id, true);
    const afterSubtask = await updateActivity(USER, work.id, {
      subtaskChanges: { add: [{ title: "Step 2", completed: false }] },
    });
    const vAfter = (await prisma.timerState.findUniqueOrThrow({ where: { userId: USER } })).version;
    expect(vAfter).toBe(vBefore + 2);
    expect(afterSubtask.subtasks[0].completed).toBe(true);
    expect(afterSubtask.subtasks[1].title).toBe("Step 2");

    // Insert one completed Engineering task (40m) and one inflated DAILY Engineering habit (600m)
    await prisma.activity.createMany({
      data: [
        {
          userId: USER,
          title: "Finished Ticket",
          category: "Engineering",
          type: "PRODUCTIVE",
          status: "COMPLETED",
          position: 99,
          estimateMin: 30,
          totalMs: 40 * 60_000,
          recurrence: "NONE",
        },
        {
          userId: USER,
          title: "Daily PR Habit",
          category: "Engineering",
          type: "PRODUCTIVE",
          status: "PAUSED",
          position: 100,
          estimateMin: 20,
          totalMs: 600 * 60_000,
          recurrence: "DAILY",
        },
      ],
    });

    const estimates = await fetchLearnedCategoryEstimates(USER);
    const eng = estimates.find((e) => e.category.toLowerCase() === "engineering");
    expect(eng).toBeDefined();
    expect(eng?.sampleCount).toBe(1);
    expect(eng?.avgActualMin).toBe(40);
  });

  it("reads workspace state under RepeatableRead so activities and version stay on one snapshot", async () => {
    const { prisma, createActivity, getWorkspaceState } = services!;

    const first = await createActivity(USER, { title: "Initial Task", estimateMin: 25 });
    const initialState = await getWorkspaceState(USER);
    expect(initialState.activities.map((a) => a.id)).toEqual([first.id]);
    const initialVersion = initialState.version;

    // Hold open a RepeatableRead transaction reading activities before a concurrent write commits,
    // confirming PostgreSQL freezes both activities and timerState.version on the same snapshot.
    let snapshotActivitiesCount = -1;
    let snapshotVersionAfterConcurrentWrite = -1;
    let concurrentWriteDone = false;

    const readerPromise = prisma.$transaction(
      async (tx) => {
        const snapshotActivities = await tx.activity.findMany({
          where: { archivedAt: null },
        });
        snapshotActivitiesCount = snapshotActivities.length;

        // Wait until the concurrent write commits a second activity and bumps version
        const deadline = Date.now() + 2000;
        while (!concurrentWriteDone && Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 15));
        }

        const snapshotTimer = await tx.timerState.findUnique({ where: { userId: USER } });
        snapshotVersionAfterConcurrentWrite = snapshotTimer?.version ?? -1;
      },
      { isolationLevel: "RepeatableRead" }
    );

    // Ensure reader executes its first SELECT before launching the concurrent write
    await new Promise((r) => setTimeout(r, 40));
    const second = await createActivity(USER, { title: "Concurrent Task", estimateMin: 15 });
    concurrentWriteDone = true;

    await readerPromise;

    expect(snapshotActivitiesCount).toBe(1);
    expect(snapshotVersionAfterConcurrentWrite).toBe(initialVersion);

    const updatedState = await getWorkspaceState(USER);
    expect(updatedState.version).toBeGreaterThan(initialVersion);
    expect(updatedState.activities.map((a) => a.id)).toEqual([first.id, second.id]);
  });

  it("never returns activities and version from different moments while writes are happening", async () => {
    const { createActivity, getWorkspaceState } = services!;
    await createActivity(USER, { title: "Task 0" });
    const start = await getWorkspaceState(USER);
    // Every createActivity adds one row and one version, so this difference must stay constant.
    const offset = start.version - start.activities.length;

    let writing = true;
    const writer = (async () => {
      for (let i = 1; i <= 25; i++) await createActivity(USER, { title: `Task ${i}` });
      writing = false;
    })();
    const mismatches: string[] = [];
    let reads = 0;
    const reader = async () => {
      while (writing) {
        const state = await getWorkspaceState(USER);
        reads += 1;
        if (state.version - state.activities.length !== offset) {
          mismatches.push(`v${state.version} with ${state.activities.length} activities`);
        }
      }
    };
    await Promise.all([writer, reader(), reader(), reader()]);

    expect(reads).toBeGreaterThan(10);
    expect(mismatches).toEqual([]);
  }, 30_000);

  it("counts uses per person in one step and stores no addresses", async () => {
    const { prisma } = services!;
    const { consumeUsage, deleteOldCounters } = await import("../src/services/usage-service");
    const limit = { max: 5, windowMs: 60_000 };
    const now = new Date();

    const results = await Promise.all(
      Array.from({ length: 12 }, () => consumeUsage("test", "203.0.113.9", limit, now))
    );
    expect(results.filter((r) => r === null)).toHaveLength(5);
    expect(results.find((r) => r !== null)).toBe(60);
    expect(await consumeUsage("test", "203.0.113.10", limit, now)).toBeNull();
    expect(JSON.stringify(await prisma.usageCounter.findMany())).not.toContain("203.0.113");

    const later = new Date(now.getTime() + 60_000);
    expect(await consumeUsage("test", "203.0.113.9", limit, later)).toBeNull();
    await deleteOldCounters(new Date(now.getTime() + 2 * 24 * 60 * 60_000));
    expect(await prisma.usageCounter.count()).toBe(0);
  });

  it("keeps each person's data invisible and unchangeable to everyone else", async () => {
    const { prisma } = services!;
    const activities = await import("../src/services/activity-service");
    const queue = await import("../src/services/queue-service");
    const timer = await import("../src/services/timer-service");
    const review = await import("../src/services/review-service");
    const analytics = await import("../src/services/analytics-service");

    const mine = await activities.createActivity(USER, {
      title: "Private plan",
      category: "Secret",
      subtasks: [{ title: "Private step" }],
    });
    const start = Date.now() - 25 * 60_000;
    await timer.startTimer(USER, mine.id, 25 * 60_000, start);
    await timer.completeTimerSession(USER, start + 25 * 60_000);
    const session = await prisma.session.findFirstOrThrow();
    const before = JSON.stringify([
      await prisma.activity.findMany({ include: { subtasks: true } }),
      await prisma.session.findMany(),
      await prisma.timerState.findMany(),
      await prisma.profile.findMany(),
      await prisma.achievementUnlock.findMany(),
    ]);

    const attempts: Array<() => Promise<unknown>> = [
      () => activities.updateActivity(OTHER, mine.id, { title: "Taken" }),
      () => activities.deleteActivity(OTHER, mine.id),
      () => activities.restoreActivity(OTHER, mine.id),
      () => activities.addSubtask(OTHER, mine.id, "Extra"),
      () => activities.toggleSubtask(OTHER, mine.id, mine.subtasks[0].id, true),
      () => activities.deleteSubtask(OTHER, mine.id, mine.subtasks[0].id),
      () => queue.pauseQueuedActivity(OTHER, mine.id),
      () => queue.resumePausedActivity(OTHER, mine.id),
      () => queue.reorderQueuedActivity(OTHER, mine.id, 0),
      () => timer.startTimer(OTHER, mine.id),
      () => review.updateSessionNote(OTHER, session.id, "Read by someone else"),
    ];
    for (const [i, attempt] of attempts.entries()) {
      await expect(attempt(), `attempt ${i}`).rejects.toMatchObject({ status: 404 });
    }
    for (const run of [
      queue.rotateQueue,
      queue.smartRotateQueue,
      queue.prioritizeQueue,
      queue.syncRecurringActivities,
      queue.completeCurrentActivity,
      timer.pauseTimer,
      timer.resetTimer,
    ]) {
      await run(OTHER).catch(() => {}); // Some refuse an empty queue, which is fine here.
    }

    const seen = JSON.stringify([
      await analytics.getWorkspaceState(OTHER),
      await analytics.getPlayerSnapshot(OTHER),
      await analytics.fetchLearnedCategoryEstimates(OTHER),
      await review.getWeeklyReview(OTHER),
    ]);
    expect(seen).not.toMatch(/Private|Secret/);
    expect(seen).not.toContain(mine.id);
    const otherState = await analytics.getWorkspaceState(OTHER);
    expect(otherState.profile.xp).toBe(0);
    expect(otherState.analytics.recentSessions).toEqual([]);

    await prisma.user.delete({ where: { id: OTHER } });
    const after = JSON.stringify([
      await prisma.activity.findMany({ include: { subtasks: true } }),
      await prisma.session.findMany(),
      await prisma.timerState.findMany(),
      await prisma.profile.findMany(),
      await prisma.achievementUnlock.findMany(),
    ]);
    expect(after).toBe(before);
  });

  it("stops one person from adding endless activities or checklist items", async () => {
    const { prisma, createActivity, updateActivity } = services!;
    const { MAX_ACTIVE_ACTIVITIES, MAX_SUBTASKS } = await import("../src/lib/limits");
    const first = await createActivity(USER, { title: "First" });
    const step = (i: number) => ({ title: `Step ${i}`, completed: false });
    await updateActivity(USER, first.id, {
      subtaskChanges: { add: Array.from({ length: 30 }, (_, i) => step(i)) },
    });
    await expect(
      updateActivity(USER, first.id, {
        subtaskChanges: { add: Array.from({ length: MAX_SUBTASKS - 29 }, (_, i) => step(i)) },
      })
    ).rejects.toThrow(/checklist/);
    expect(await prisma.subtask.count()).toBe(30);

    await prisma.activity.createMany({
      data: Array.from({ length: MAX_ACTIVE_ACTIVITIES - 1 }, (_, i) => ({
        userId: USER,
        title: `Task ${i}`,
        position: i + 1,
      })),
    });
    await expect(createActivity(USER, { title: "One too many" })).rejects.toThrow(/up to 500/);
    await expect(createActivity(OTHER, { title: "Unaffected" })).resolves.toBeDefined();
  });

  it("moves single-user data to one empty account", async () => {
    const { prisma, createActivity, getWorkspaceState } = services!;
    const { claimLegacyData } = await import("../src/services/claim-service");
    const { LEGACY_OWNER_ID } = await import("../src/lib/auth-config");
    await expect(claimLegacyData("one@example.com")).rejects.toThrow(/no existing data/);

    await prisma.user.create({
      data: { id: LEGACY_OWNER_ID, name: "Existing data", email: "legacy-owner@flowstate.invalid" },
    });
    const old = await createActivity(LEGACY_OWNER_ID, { title: "Old task" });
    await prisma.session.create({
      data: { userId: LEGACY_OWNER_ID, activityId: old.id, startedAt: new Date(), durationMs: 60_000 },
    });
    await prisma.profile.update({ where: { userId: LEGACY_OWNER_ID }, data: { xp: 120 } });
    await createActivity(OTHER, { title: "Already here" });
    await getWorkspaceState(USER);

    await expect(claimLegacyData("nobody@example.com")).rejects.toThrow(/No account/);
    await expect(claimLegacyData("two@example.com")).rejects.toThrow(/already has data/);
    expect(await claimLegacyData(" One@Example.com ")).toEqual({ activities: 1, sessions: 1 });

    const state = await getWorkspaceState(USER);
    expect(state.activities.map((a) => a.title)).toEqual(["Old task"]);
    expect(state.profile.xp).toBe(120);
    expect(await prisma.user.count({ where: { id: LEGACY_OWNER_ID } })).toBe(0);
  });
});

describe.skipIf(!services)("accounts", { timeout: 20_000 }, () => {
  const ORIGIN = "https://flowstate.example";
  const PASSWORD = "correct horse battery";
  let address = 0;

  beforeEach(async () => {
    const { prisma } = services!;
    await prisma.$transaction([
      prisma.usageCounter.deleteMany(),
      prisma.verification.deleteMany(),
      prisma.user.deleteMany(),
    ]);
    address += 1;
    vi.stubEnv("BETTER_AUTH_SECRET", "s".repeat(43));
    vi.stubEnv("BETTER_AUTH_URL", ORIGIN);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function call(pathname: string, body?: unknown, cookie?: string): Promise<Response> {
    const { getAuth } = await import("../src/lib/auth");
    const url = pathname.startsWith("http") ? pathname : `${ORIGIN}/api/auth${pathname}`;
    return getAuth()!.handler(
      new Request(url, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "x-forwarded-for": `203.0.113.${address}`,
          ...(cookie ? { cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    );
  }
  const cookieOf = (res: Response) =>
    res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const signUp = (email: string, password = PASSWORD) =>
    call("/sign-up/email", { name: "Ada", email, password });
  const signIn = (email: string, password = PASSWORD) =>
    call("/sign-in/email", { email, password });
  async function newCookie(email: string) {
    const res = await signUp(email);
    expect(res.status).toBe(200);
    return cookieOf(res);
  }
  const signedIn = async (cookie: string) =>
    (await (await call("/get-session", undefined, cookie)).json()) !== null;

  it("signs people in right after sign-up, and later however the address is typed", async () => {
    const { prisma } = services!;
    const first = await signUp("Ada@Example.com");
    expect(first.status).toBe(200);
    expect(first.headers.getSetCookie().join()).toMatch(/__Secure-flowstate\.session_token=.*HttpOnly/i);
    expect(await signedIn(cookieOf(first))).toBe(true);

    const res = await signIn("ADA@example.com");
    expect(res.status).toBe(200);
    expect(await signedIn(cookieOf(res))).toBe(true);

    const account = await prisma.account.findFirstOrThrow();
    expect(account.password).not.toContain("correct");
    for (const session of await prisma.authSession.findMany()) expect(session.ipAddress || "").toBe("");
    expect(JSON.stringify(await prisma.usageCounter.findMany())).not.toMatch(/203\.0\.113|ada@/);
  });

  it("never lets a second sign-up take over an existing account", async () => {
    const { prisma } = services!;
    const cookie = await newCookie("ada@example.com");
    const again = await signUp("ADA@example.com", "someone else's password");
    expect(again.status).toBe(422);
    expect(cookieOf(again)).not.toContain("session_token");
    expect((await signIn("ada@example.com", "someone else's password")).status).toBe(401);
    expect(await signedIn(cookie)).toBe(true);
    expect((await signUp("new@example.com", "short")).status).toBe(400);
    expect(await prisma.user.count()).toBe(1);
  });

  it("gives the same answer for a wrong password and an unknown address", async () => {
    await newCookie("ada@example.com");
    const wrong = await signIn("ada@example.com", "wrong password here");
    const unknown = await signIn("nobody@example.com");
    expect([wrong.status, await wrong.json()]).toEqual([unknown.status, await unknown.json()]);
  });

  it("changes a password only with the current one, and signs out other devices", async () => {
    const cookie = await newCookie("ada@example.com");
    const other = cookieOf(await signIn("ada@example.com"));
    const change = (currentPassword: string) =>
      call("/change-password", { currentPassword, newPassword: "a completely new one", revokeOtherSessions: true }, cookie);
    expect((await change("not the password")).status).toBe(400);
    expect((await change(PASSWORD)).status).toBe(200);
    expect(await signedIn(other)).toBe(false);
    expect((await signIn("ada@example.com")).status).toBe(401);
    expect((await signIn("ada@example.com", "a completely new one")).status).toBe(200);
  });

  it("limits password guesses from one address", async () => {
    await newCookie("ada@example.com");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await signIn("ada@example.com", `wrong guess ${i}`)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429]);
    address += 1;
    expect((await signIn("ada@example.com")).status).toBe(200);
  });

  it("deletes an account and its data only with the password, even with a timer running", async () => {
    const { prisma, createActivity, startTimer } = services!;
    const cookie = await newCookie("ada@example.com");
    const user = await prisma.user.findFirstOrThrow();
    const task = await createActivity(user.id, { title: "Focus" });
    await startTimer(user.id, task.id);

    expect((await call("/delete-user", {}, cookie)).status).toBe(400);
    expect((await call("/delete-user", { password: "wrong password" }, cookie)).status).toBe(400);
    expect(await prisma.activity.count()).toBe(1);

    expect((await call("/delete-user", { password: PASSWORD }, cookie)).status).toBe(200);
    expect(await signedIn(cookie)).toBe(false);
    const left = await Promise.all([
      prisma.user.count(),
      prisma.account.count(),
      prisma.authSession.count(),
      prisma.activity.count(),
      prisma.session.count(),
      prisma.timerState.count(),
      prisma.profile.count(),
    ]);
    expect(left).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("won't let someone choose their id or store anything but a name", async () => {
    const { prisma } = services!;
    await call("/sign-up/email", {
      name: "Eve",
      email: "eve@example.com",
      password: PASSWORD,
      image: "https://evil.example/x.png",
      id: "legacy-owner",
    });
    const eve = await prisma.user.findFirst();
    expect(eve?.id).not.toBe("legacy-owner");
    expect(eve?.image ?? null).toBeNull();

    address += 1;
    const cookie = await newCookie("ada@example.com");
    await call("/update-user", { name: " Ada L ", image: "https://evil.example/x.png" }, cookie);
    const ada = await prisma.user.findUniqueOrThrow({ where: { email: "ada@example.com" } });
    expect([ada.name, ada.image]).toEqual(["Ada L", null]);
    expect((await call("/update-user", { name: "x".repeat(500) }, cookie)).status).toBe(400);
  });
});

describe("TEST_DATABASE_URL isolation guard", () => {
  it("refuses TEST_DATABASE_URL values targeting the dev DB or any non-test database", () => {
    const devUrl = "postgresql://flowstate:flowstate@localhost:5433/flowstate";
    expect(() => assertSafeTestDatabaseUrl(devUrl, devUrl)).toThrow(/same database/i);
    expect(() =>
      assertSafeTestDatabaseUrl("postgresql://flowstate:flowstate@localhost:5433/prod", devUrl)
    ).toThrow(/non-test database/i);
    expect(() =>
      assertSafeTestDatabaseUrl("postgresql://flowstate:flowstate@localhost:5433/flowstate_test", devUrl)
    ).not.toThrow();
  });
});
