import { publicErrorMessage } from "@/lib/api-error";
import { FlowstateWorkspace } from "@/components/flowstate-workspace";
import { requirePageUser } from "@/lib/current-user";
import { getWorkspaceState } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requirePageUser("/");
  try {
    const initialState = await getWorkspaceState(user.id);
    return <FlowstateWorkspace userId={user.id} initialState={initialState} />;
  } catch (err) {
    const dbError = publicErrorMessage(err);
    return <FlowstateWorkspace userId={user.id} initialState={null} dbError={dbError} />;
  }
}
