import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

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
    await probeClient.$queryRaw`SELECT "key", "count", "windowStart" FROM "LoginAttempt" LIMIT 0`;
    await probeClient.$queryRaw`SELECT "activeSessionId", "version" FROM "TimerState" LIMIT 0`;
  } catch {
    needsPush = true;
  } finally {
    await probeClient.$disconnect().catch(() => {});
  }

  if (needsPush) {
    execSync("npx prisma db push --skip-generate --accept-data-loss", {
      cwd: ROOT_DIR,
      env: { ...process.env, DATABASE_URL: testUrl },
      stdio: "pipe",
    });
  }

  return testUrl;
}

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
      services.prisma.loginAttempt.deleteMany(),
      services.prisma.achievementUnlock.deleteMany(),
      services.prisma.session.deleteMany(),
      services.prisma.subtask.deleteMany(),
      services.prisma.timerState.deleteMany(),
      services.prisma.activity.deleteMany(),
      services.prisma.profile.deleteMany(),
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
    await prisma.timerState.create({ data: { id: 1, durationMs: 25 * 60_000 } });
    await prisma.profile.create({ data: { id: 1, xp: 0, dailyGoal: 60, timezone: "UTC" } });

    const events: string[] = [];
    let tx2WaitMs = 0;
    let tx2ObservedDurationMs = 0;

    const tx1 = prisma.$transaction(async (tx) => {
      await lockTimerSingletons(tx);
      events.push("tx1-locked");
      await tx.$executeRaw`SELECT pg_sleep(0.18)`;
      await tx.timerState.update({
        where: { id: 1 },
        data: { durationMs: 45 * 60_000 },
      });
      events.push("tx1-updating");
    });

    const tx2 = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        const started = Date.now();
        prisma
          .$transaction(async (tx) => {
            const { timer } = await lockTimerSingletons(tx);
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
    const task = await createActivity({ title: "Concurrent PG Focus", estimateMin: 25 });

    const startMs = Date.now() - 25 * 60_000;
    await startTimer(task.id, 25 * 60_000, startMs);

    const [r1, r2] = await Promise.all([
      completeTimerSession(startMs + 25 * 60_000),
      completeTimerSession(startMs + 25 * 60_000),
    ]);

    expect([r1.completed, r2.completed].filter(Boolean)).toHaveLength(1);
    expect(r1.xpEarned + r2.xpEarned).toBe(50);

    const [sessions, profile, row, timer] = await Promise.all([
      prisma.session.findMany(),
      prisma.profile.findUniqueOrThrow({ where: { id: 1 } }),
      prisma.activity.findUniqueOrThrow({ where: { id: task.id } }),
      prisma.timerState.findUniqueOrThrow({ where: { id: 1 } }),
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

    const work = await createActivity({
      title: "Core Task",
      category: "Engineering",
      estimateMin: 40,
      priority: 2,
      subtasks: [{ title: "Step 1" }],
    });
    expect(work.subtasks).toHaveLength(1);

    const restBreak = await createActivity({
      title: "Restorative Break",
      category: "Recovery",
      type: "RESTORATIVE",
      estimateMin: 5,
      priority: 1,
      isBreak: true,
    });
    await updateActivity(restBreak.id, { title: "Coffee Stretch", category: "Health" });
    await reorderQueuedActivity(restBreak.id, 0);

    const t0 = Date.now() - 5 * 60_000;
    await startTimer(restBreak.id, 5 * 60_000, t0);
    await completeTimerSession(t0 + 5 * 60_000);

    const active = await listActivities();
    expect(active.map((a) => a.id)).toEqual([work.id, restBreak.id]);

    // DB version increments atomically across transactions
    const vBefore = (await prisma.timerState.findUniqueOrThrow({ where: { id: 1 } })).version;
    await services!.toggleSubtask(work.id, work.subtasks[0].id, true);
    const afterSubtask = await updateActivity(work.id, {
      subtaskChanges: { add: [{ title: "Step 2", completed: false }] },
    });
    const vAfter = (await prisma.timerState.findUniqueOrThrow({ where: { id: 1 } })).version;
    expect(vAfter).toBe(vBefore + 2);
    expect(afterSubtask.subtasks[0].completed).toBe(true);
    expect(afterSubtask.subtasks[1].title).toBe("Step 2");

    // Insert one completed Engineering task (40m) and one inflated DAILY Engineering habit (600m)
    await prisma.activity.createMany({
      data: [
        {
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

    const estimates = await fetchLearnedCategoryEstimates();
    const eng = estimates.find((e) => e.category.toLowerCase() === "engineering");
    expect(eng).toBeDefined();
    expect(eng?.sampleCount).toBe(1);
    expect(eng?.avgActualMin).toBe(40);
  });

  it("reads workspace state under RepeatableRead so activities and version stay on one snapshot", async () => {
    const { prisma, createActivity, getWorkspaceState } = services!;

    const first = await createActivity({ title: "Initial Task", estimateMin: 25 });
    const initialState = await getWorkspaceState();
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

        const snapshotTimer = await tx.timerState.findUnique({ where: { id: 1 } });
        snapshotVersionAfterConcurrentWrite = snapshotTimer?.version ?? -1;
      },
      { isolationLevel: "RepeatableRead" }
    );

    // Ensure reader executes its first SELECT before launching the concurrent write
    await new Promise((r) => setTimeout(r, 40));
    const second = await createActivity({ title: "Concurrent Task", estimateMin: 15 });
    concurrentWriteDone = true;

    await readerPromise;

    expect(snapshotActivitiesCount).toBe(1);
    expect(snapshotVersionAfterConcurrentWrite).toBe(initialVersion);

    const updatedState = await getWorkspaceState();
    expect(updatedState.version).toBeGreaterThan(initialVersion);
    expect(updatedState.activities.map((a) => a.id)).toEqual([first.id, second.id]);
  });

  it("never returns activities and version from different moments while writes are happening", async () => {
    const { createActivity, getWorkspaceState } = services!;
    await createActivity({ title: "Task 0" });
    const start = await getWorkspaceState();
    // Every createActivity adds one row and one version, so this difference must stay constant.
    const offset = start.version - start.activities.length;

    let writing = true;
    const writer = (async () => {
      for (let i = 1; i <= 25; i++) await createActivity({ title: `Task ${i}` });
      writing = false;
    })();
    const mismatches: string[] = [];
    let reads = 0;
    const reader = async () => {
      while (writing) {
        const state = await getWorkspaceState();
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

  it("limits password guesses per address, even when they arrive at once", async () => {
    const { prisma } = services!;
    const { LOGIN_WINDOW_MS, MAX_ATTEMPTS_PER_ADDRESS, clearLoginAttempts, registerLoginAttempt } =
      await import("../src/services/login-throttle-service");
    const secret = "s".repeat(43);
    const now = new Date();

    const results = await Promise.all(
      Array.from({ length: 12 }, () => registerLoginAttempt("203.0.113.9", secret, now))
    );
    expect(results.filter((r) => r === null)).toHaveLength(MAX_ATTEMPTS_PER_ADDRESS);
    expect(results.find((r) => r !== null)).toBe(LOGIN_WINDOW_MS / 1000);
    expect(await registerLoginAttempt("203.0.113.10", secret, now)).toBeNull();

    const rows = await prisma.loginAttempt.findMany();
    expect(JSON.stringify(rows)).not.toContain("203.0.113");
    // Blocked guesses don't use up the limit shared by everyone.
    expect(rows.find((r) => r.key === "total")?.count).toBe(MAX_ATTEMPTS_PER_ADDRESS + 1);

    const later = new Date(now.getTime() + LOGIN_WINDOW_MS);
    expect(await registerLoginAttempt("203.0.113.9", secret, later)).toBeNull();
    await clearLoginAttempts("203.0.113.9", secret, later);
    expect(await registerLoginAttempt("203.0.113.9", secret, later)).toBeNull();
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
