import { useEffect } from "react";
import { setActiveUser, userScopedKey } from "@/lib/active-user";
import { PREFERENCES_KEY, useFlowstateStore } from "@/stores/flowstate-store";

/** Ties this page's requests, saved settings and tab messages to the person who opened it. */
export function useActiveUser(userId: string): void {
  // Set while rendering, so it's in place before any child effect sends a request.
  const samePerson = setActiveUser(userId);
  useEffect(() => {
    if (!samePerson) {
      // Next.js can refresh a page without reloading it. Reload to drop the last person's data.
      window.location.reload();
      return;
    }
    useFlowstateStore.persist.setOptions({ name: userScopedKey(PREFERENCES_KEY) });
    void useFlowstateStore.persist.rehydrate();
  }, [samePerson]);
}
