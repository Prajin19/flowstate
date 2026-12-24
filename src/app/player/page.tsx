import { publicErrorMessage } from "@/lib/api-error";
import { requirePageUser } from "@/lib/current-user";
import { PlayerClient } from "@/components/player-client";
import { getPlayerSnapshot } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export default async function PlayerPage() {
  const user = await requirePageUser("/player");
  try {
    const snapshot = await getPlayerSnapshot(user.id);
    return <PlayerClient userId={user.id} initialSnapshot={snapshot} />;
  } catch (err) {
    const dbError = publicErrorMessage(err);
    return <PlayerClient userId={user.id} initialSnapshot={null} dbError={dbError} />;
  }
}
