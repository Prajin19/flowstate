import { PrismaClient } from "@prisma/client";
import * as rewards from "../src/services/rewards";

const prisma = new PrismaClient();

async function main() {
  const existingCount = await prisma.activity.count();
  if (existingCount > 0) {
    console.log("Database already seeded; skipping initial seed.");
    return;
  }

  const now = new Date();
  const daysAgo = (days: number, hour = 10) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - days);
    d.setUTCHours(hour, 0, 0, 0);
    return d;
  };

  const deepWork = await prisma.activity.create({
    data: {
      title: "Ship core API integration",
      category: "Engineering",
      type: "PRODUCTIVE",
      priority: 3,
      estimateMin: 45,
      status: "QUEUED",
      position: 0,
      totalMs: 45 * 60000,
    },
  });

  const walk = await prisma.activity.create({
    data: {
      title: "Midday walk & hydration",
      category: "Health",
      type: "RESTORATIVE",
      priority: 2,
      estimateMin: 15,
      status: "QUEUED",
      position: 1,
      totalMs: 15 * 60000,
    },
  });

  await prisma.activity.create({
    data: {
      title: "Review pull requests & architecture notes",
      category: "Engineering",
      type: "PRODUCTIVE",
      priority: 2,
      estimateMin: 25,
      status: "QUEUED",
      position: 2,
      totalMs: 0,
    },
  });

  await prisma.activity.create({
    data: {
      title: "Inbox zero & weekly admin",
      category: "Operations",
      type: "ESSENTIAL",
      priority: 1,
      estimateMin: 20,
      status: "PAUSED",
      position: 3,
      totalMs: 0,
    },
  });

  const sessionData = [
    { activityId: deepWork.id, startedAt: daysAgo(2, 9), durationMs: 25 * 60000 },
    { activityId: walk.id, startedAt: daysAgo(1, 13), durationMs: 15 * 60000 },
    { activityId: deepWork.id, startedAt: daysAgo(0, 9), durationMs: 20 * 60000 },
  ];

  await prisma.session.createMany({ data: sessionData });

  const totalXp = sessionData.reduce(
    (sum, s) => sum + rewards.xpForSession(s.durationMs),
    0
  );

  await prisma.profile.upsert({
    where: { id: 1 },
    update: { xp: totalXp, dailyGoal: 60 },
    create: { id: 1, xp: totalXp, dailyGoal: 60 },
  });

  await prisma.timerState.upsert({
    where: { id: 1 },
    update: {
      activityId: deepWork.id,
      status: "IDLE",
      durationMs: deepWork.estimateMin * 60000,
      startedAt: null,
      accumulated: 0,
    },
    create: {
      id: 1,
      activityId: deepWork.id,
      status: "IDLE",
      durationMs: deepWork.estimateMin * 60000,
      startedAt: null,
      accumulated: 0,
    },
  });

  console.log("Seeded Flowstate database successfully.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
