import {
  observeQueryOptions,
  useLocalQuery,
  withFreshness,
  type LocalQueriesInput,
} from "@/data/query";
import { queryClient } from "@/data/query-client";
import { getDesktopDaemonStatus, shouldUseDesktopDaemon } from "@/desktop/daemon/desktop-daemon";

const DESKTOP_DAEMON_SERVER_ID_QUERY_KEY = ["desktop-daemon-server-id"] as const;

export type LocalDaemonServerIdState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "resolved"; serverId: string | null };

async function loadDesktopDaemonIdentity(): Promise<LocalDaemonServerIdState> {
  const status = await getDesktopDaemonStatus();
  const serverId = status.serverId.trim();
  if (serverId.length > 0) {
    return { status: "resolved", serverId };
  }
  // The desktop answers rather than rejects while it cannot name its daemon yet.
  if (status.status === "starting") {
    return { status: "loading" };
  }
  if (status.status === "errored") {
    return { status: "error" };
  }
  return { status: "resolved", serverId: null };
}

function localDaemonServerIdQueryOptions(): LocalQueriesInput<LocalDaemonServerIdState> {
  return {
    queryKey: DESKTOP_DAEMON_SERVER_ID_QUERY_KEY,
    queryFn: loadDesktopDaemonIdentity,
    enabled: shouldUseDesktopDaemon(),
    dataShape: "value",
    staleTimeMs: "untilInvalidated",
    gcTime: Infinity,
    refetchInterval: (activeQuery) => {
      const identity = activeQuery.state.data;
      return identity?.status === "resolved" && identity.serverId ? false : 1000;
    },
    refetchOnMount: false,
    retry: false,
  };
}

function useLocalDaemonServerIdQuery() {
  return useLocalQuery(localDaemonServerIdQueryOptions());
}

export function useLocalDaemonServerId(): string | null {
  const identity = useLocalDaemonServerIdState();
  return identity.status === "resolved" ? identity.serverId : null;
}

function toLocalDaemonServerIdState(
  query: { status?: "pending" | "error" | "success"; data?: LocalDaemonServerIdState },
): LocalDaemonServerIdState {
  if (!shouldUseDesktopDaemon()) {
    return { status: "resolved", serverId: null };
  }
  if (query.status === "error") {
    return { status: "error" };
  }
  return query.data ?? { status: "loading" };
}

export function useLocalDaemonServerIdState(): LocalDaemonServerIdState {
  return toLocalDaemonServerIdState(useLocalDaemonServerIdQuery());
}

/**
 * The same state for code outside React. Observing runs the query the hooks run, in the app's
 * query client, until `release()`.
 */
export function observeLocalDaemonServerIdState(
  listener: (state: LocalDaemonServerIdState) => void,
): { current(): LocalDaemonServerIdState; release(): void } {
  const current = () =>
    toLocalDaemonServerIdState(
      queryClient.getQueryState<LocalDaemonServerIdState>(DESKTOP_DAEMON_SERVER_ID_QUERY_KEY) ?? {},
    );
  const release = observeQueryOptions(
    withFreshness(localDaemonServerIdQueryOptions()),
    queryClient,
    () => listener(current()),
  );
  return { current, release };
}

export function useIsLocalDaemon(serverId: string): boolean {
  const normalizedServerId = serverId.trim();
  const localServerId = useLocalDaemonServerId();

  if (localServerId === null || normalizedServerId.length === 0) {
    return false;
  }

  return localServerId === normalizedServerId;
}

/** True once the local daemon is known and it is some other host; false while that is unknown. */
export function useIsConfirmedNotLocalDaemon(serverId: string): boolean {
  const identity = useLocalDaemonServerIdState();
  return identity.status === "resolved" && identity.serverId !== serverId.trim();
}
