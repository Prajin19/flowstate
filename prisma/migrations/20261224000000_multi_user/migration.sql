-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "image" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- Data from the single-user version goes to a placeholder owner that nobody can sign in as.
-- `npm run data:claim` moves it to a real account. An empty database gets no placeholder.
INSERT INTO "User" ("id", "name", "email")
SELECT 'legacy-owner', 'Existing data', 'legacy-owner@flowstate.invalid'
WHERE EXISTS (SELECT 1 FROM "Activity")
   OR EXISTS (SELECT 1 FROM "Profile")
   OR EXISTS (SELECT 1 FROM "TimerState")
   OR EXISTS (SELECT 1 FROM "AchievementUnlock");

-- DropForeignKey
ALTER TABLE "Session" DROP CONSTRAINT "Session_activityId_fkey";

-- DropIndex
DROP INDEX "Activity_status_position_idx";

-- DropIndex
DROP INDEX "Activity_archivedAt_status_position_idx";

-- DropIndex
DROP INDEX "Session_startedAt_idx";

-- DropIndex
DROP INDEX "Session_activityId_idx";

-- AlterTable
ALTER TABLE "Activity" ADD COLUMN     "userId" TEXT;
UPDATE "Activity" SET "userId" = 'legacy-owner';
ALTER TABLE "Activity" ALTER COLUMN "userId" SET NOT NULL;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "userId" TEXT;
UPDATE "Session" SET "userId" = 'legacy-owner';
ALTER TABLE "Session" ALTER COLUMN "userId" SET NOT NULL;

-- AlterTable
ALTER TABLE "TimerState" ADD COLUMN     "userId" TEXT;
UPDATE "TimerState" SET "userId" = 'legacy-owner';
ALTER TABLE "TimerState" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "TimerState" DROP CONSTRAINT "TimerState_pkey",
DROP COLUMN "id",
ADD CONSTRAINT "TimerState_pkey" PRIMARY KEY ("userId");

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "userId" TEXT;
UPDATE "Profile" SET "userId" = 'legacy-owner';
ALTER TABLE "Profile" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "Profile" DROP CONSTRAINT "Profile_pkey",
DROP COLUMN "id",
ADD CONSTRAINT "Profile_pkey" PRIMARY KEY ("userId");

-- AlterTable
ALTER TABLE "AchievementUnlock" ADD COLUMN     "userId" TEXT;
UPDATE "AchievementUnlock" SET "userId" = 'legacy-owner';
ALTER TABLE "AchievementUnlock" ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "AchievementUnlock" DROP CONSTRAINT "AchievementUnlock_pkey",
ADD CONSTRAINT "AchievementUnlock_pkey" PRIMARY KEY ("userId", "id");

-- DropTable
DROP TABLE "LoginAttempt";

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" TEXT NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UsageCounter" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UsageCounter_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_token_key" ON "AuthSession"("token");

-- CreateIndex
CREATE INDEX "AuthSession_userId_idx" ON "AuthSession"("userId");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE INDEX "Verification_identifier_idx" ON "Verification"("identifier");

-- CreateIndex
CREATE INDEX "UsageCounter_windowStart_idx" ON "UsageCounter"("windowStart");

-- CreateIndex
CREATE INDEX "Activity_userId_archivedAt_status_position_idx" ON "Activity"("userId", "archivedAt", "status", "position");

-- CreateIndex
CREATE UNIQUE INDEX "Activity_id_userId_key" ON "Activity"("id", "userId");

-- CreateIndex
CREATE INDEX "Session_userId_startedAt_idx" ON "Session"("userId", "startedAt");

-- CreateIndex
CREATE INDEX "Session_activityId_userId_idx" ON "Session"("activityId", "userId");

-- CreateIndex
CREATE INDEX "TimerState_activityId_idx" ON "TimerState"("activityId");

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Activity" ADD CONSTRAINT "Activity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_activityId_userId_fkey" FOREIGN KEY ("activityId", "userId") REFERENCES "Activity"("id", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TimerState" ADD CONSTRAINT "TimerState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AchievementUnlock" ADD CONSTRAINT "AchievementUnlock_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

