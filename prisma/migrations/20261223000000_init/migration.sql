-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('PRODUCTIVE', 'RESTORATIVE', 'ENTERTAINMENT', 'ESSENTIAL');

-- CreateEnum
CREATE TYPE "QueueStatus" AS ENUM ('QUEUED', 'PAUSED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "TimerStatus" AS ENUM ('IDLE', 'RUNNING', 'PAUSED');

-- CreateEnum
CREATE TYPE "RecurrenceRule" AS ENUM ('NONE', 'DAILY', 'WEEKLY');

-- CreateTable
CREATE TABLE "Activity" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'General',
    "type" "ActivityType" NOT NULL DEFAULT 'PRODUCTIVE',
    "priority" INTEGER NOT NULL DEFAULT 2,
    "estimateMin" INTEGER NOT NULL DEFAULT 25,
    "deadline" TIMESTAMP(3),
    "status" "QueueStatus" NOT NULL DEFAULT 'QUEUED',
    "position" INTEGER NOT NULL,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "rotateCount" INTEGER NOT NULL DEFAULT 0,
    "recurrence" "RecurrenceRule" NOT NULL DEFAULT 'NONE',
    "recurrenceDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "habitStreak" INTEGER NOT NULL DEFAULT 0,
    "habitLastCompletedDay" TEXT,
    "habitNextDueDay" TEXT,
    "isBreak" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "durationMs" INTEGER NOT NULL,
    "note" TEXT,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TimerState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "activityId" TEXT,
    "status" "TimerStatus" NOT NULL DEFAULT 'IDLE',
    "durationMs" INTEGER NOT NULL DEFAULT 1500000,
    "startedAt" TIMESTAMP(3),
    "accumulated" INTEGER NOT NULL DEFAULT 0,
    "committedMs" INTEGER NOT NULL DEFAULT 0,
    "activeSessionId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "TimerState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Profile" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "xp" INTEGER NOT NULL DEFAULT 0,
    "dailyGoal" INTEGER NOT NULL DEFAULT 60,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AchievementUnlock" (
    "id" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unlockedDay" TEXT NOT NULL,

    CONSTRAINT "AchievementUnlock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subtask" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Subtask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Activity_status_position_idx" ON "Activity"("status", "position");

-- CreateIndex
CREATE INDEX "Activity_archivedAt_status_position_idx" ON "Activity"("archivedAt", "status", "position");

-- CreateIndex
CREATE INDEX "Session_startedAt_idx" ON "Session"("startedAt");

-- CreateIndex
CREATE INDEX "Session_activityId_idx" ON "Session"("activityId");

-- CreateIndex
CREATE INDEX "Subtask_activityId_position_idx" ON "Subtask"("activityId", "position");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimerState" ADD CONSTRAINT "TimerState_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subtask" ADD CONSTRAINT "Subtask_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

