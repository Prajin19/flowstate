import { publicErrorMessage } from "@/lib/api-error";
import { FlowstateWorkspace } from "@/components/flowstate-workspace";
import { getAuthConfig } from "@/lib/auth";
import { getWorkspaceState } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const canLogOut = getAuthConfig() !== null;
  try {
    const initialState = await getWorkspaceState();
    return <FlowstateWorkspace initialState={initialState} canLogOut={canLogOut} />;
  } catch (err) {
    const dbError = publicErrorMessage(err);
    return <FlowstateWorkspace initialState={null} dbError={dbError} canLogOut={canLogOut} />;
  }
}
