import { userScopedKey } from "@/lib/active-user";
import type { WorkspaceStateDTO } from "@/types/flowstate";

const CHANNEL_NAME = "flowstate-sync";

interface SyncMessage {
  type: "STATE_UPDATED";
  senderId: string;
  version?: number;
  state: WorkspaceStateDTO;
}

const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab_${Math.random().toString(36).slice(2)}`;

let sharedChannel: BroadcastChannel | null = null;
let sharedChannelName = "";

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  const name = userScopedKey(CHANNEL_NAME);
  if (!sharedChannel || sharedChannelName !== name) {
    sharedChannel?.close();
    sharedChannel = new BroadcastChannel(name);
    sharedChannelName = name;
  }
  return sharedChannel;
}

function extractMessageVersion(data: SyncMessage): number | null {
  if (typeof data.version === "number" && Number.isFinite(data.version)) {
    return data.version;
  }
  if (typeof data.state?.version === "number" && Number.isFinite(data.state.version)) {
    return data.state.version;
  }
  return null;
}

export function broadcastWorkspaceState(state: WorkspaceStateDTO): void {
  const ch = getChannel();
  if (!ch) return;
  const version =
    typeof state.version === "number" && Number.isFinite(state.version)
      ? state.version
      : undefined;
  const msg: SyncMessage = {
    type: "STATE_UPDATED",
    senderId: TAB_ID,
    version,
    state,
  };
  ch.postMessage(msg);
}

export function subscribeWorkspaceSync(
  onRemoteState: (state: WorkspaceStateDTO) => void
): () => void {
  const ch = getChannel();
  if (!ch) return () => {};

  let lastReceivedVersion = 0;

  const handler = (event: MessageEvent<SyncMessage>) => {
    const data = event.data;
    if (!data || data.type !== "STATE_UPDATED" || !data.state) return;
    if (data.senderId === TAB_ID) return;

    const incomingVersion = extractMessageVersion(data);
    if (incomingVersion !== null) {
      if (incomingVersion <= lastReceivedVersion) return;
      lastReceivedVersion = incomingVersion;
    }

    onRemoteState(data.state);
  };

  ch.addEventListener("message", handler);
  return () => {
    ch.removeEventListener("message", handler);
  };
}
