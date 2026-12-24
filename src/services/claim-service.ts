import { LEGACY_OWNER_ID } from "@/lib/auth-config";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";

/** Moves everything from the single-user version to one empty account. */
export async function claimLegacyData(
  email: string
): Promise<{ activities: number; sessions: number }> {
  return prisma.$transaction(async (tx) => {
    const legacy = await tx.user.findUnique({ where: { id: LEGACY_OWNER_ID } });
    if (!legacy) throw new NotFoundError("There is no existing data to move.");

    const user = await tx.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    if (!user || user.id === LEGACY_OWNER_ID) {
      throw new NotFoundError("No account uses that email. Sign up in the app first.");
    }

    const target = { userId: user.id };
    const [ownActivities, ownAchievements] = await Promise.all([
      tx.activity.count({ where: target }),
      tx.achievementUnlock.count({ where: target }),
    ]);
    if (ownActivities > 0 || ownAchievements > 0) {
      throw new ValidationError("That account already has data, so nothing was moved.");
    }

    // Opening the app once creates these two rows. The existing ones replace them.
    await tx.timerState.deleteMany({ where: target });
    await tx.profile.deleteMany({ where: target });

    const from = { userId: LEGACY_OWNER_ID };
    const sessions = await tx.session.count({ where: from });
    // Focus sessions follow their activity through the foreign key.
    const { count: activities } = await tx.activity.updateMany({ where: from, data: target });
    await tx.timerState.updateMany({ where: from, data: target });
    await tx.profile.updateMany({ where: from, data: target });
    await tx.achievementUnlock.updateMany({ where: from, data: target });

    const moved = await tx.session.count({ where: target });
    if (moved !== sessions) throw new Error("Some sessions were not moved. Nothing was changed.");
    await tx.user.delete({ where: { id: LEGACY_OWNER_ID } });
    return { activities, sessions };
  });
}
