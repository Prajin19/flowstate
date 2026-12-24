import { PrismaClient } from "@prisma/client";
import * as rewards from "../src/services/rewards";

const prisma = new PrismaClient();

async function main() {
  const index = process.argv.indexOf("--email");
  const email = index > 0 ? process.argv[index + 1]?.trim().toLowerCase() : undefined;
  const user = email ? await prisma.user.findUnique({ where: { email } }) : null;
  if (!user) {
    throw new Error("Add the email of an existing account: npm run db:seed -- --email you@example.com");
  }
  const userId = user.id;

  if ((await prisma.activity.count({ where: { userId } })) > 0) {
    console.log("That account already has activities; nothing was added.");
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
      userId,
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
      userId,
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
      userId,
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
      userId,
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
    { userId, activityId: deepWork.id, startedAt: daysAgo(2, 9), durationMs: 25 * 60000 },
    { userId, activityId: walk.id, startedAt: daysAgo(1, 13), durationMs: 15 * 60000 },
    { userId, activityId: deepWork.id, startedAt: daysAgo(0, 9), durationMs: 20 * 60000 },
  ];

  await prisma.session.createMany({ data: sessionData });

  const totalXp = sessionData.reduce(
    (sum, s) => sum + rewards.xpForSession(s.durationMs),
    0
  );

  await prisma.profile.upsert({
    where: { userId },
    update: { xp: totalXp, dailyGoal: 60 },
    create: { userId, xp: totalXp, dailyGoal: 60 },
  });

  await prisma.timerState.upsert({
    where: { userId },
    update: {
      activityId: deepWork.id,
      status: "IDLE",
      durationMs: deepWork.estimateMin * 60000,
      startedAt: null,
      accumulated: 0,
    },
    create: {
      userId,
      activityId: deepWork.id,
      status: "IDLE",
      durationMs: deepWork.estimateMin * 60000,
      startedAt: null,
      accumulated: 0,
    },
  });

  console.log("Added sample activities to that account.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
