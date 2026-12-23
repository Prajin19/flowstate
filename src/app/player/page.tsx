import { publicErrorMessage } from "@/lib/api-error";
import { PlayerClient } from "@/components/player-client";
import { getPlayerSnapshot } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export default async function PlayerPage() {
  try {
    const snapshot = await getPlayerSnapshot();
    return <PlayerClient initialSnapshot={snapshot} />;
  } catch (err) {
    const dbError = publicErrorMessage(err);
    return <PlayerClient initialSnapshot={null} dbError={dbError} />;
  }
}
