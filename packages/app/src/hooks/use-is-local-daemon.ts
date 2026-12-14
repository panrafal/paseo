import { QueryObserver, useQuery, type QueryObserverResult } from "@tanstack/react-query";
import { queryClient } from "@/data/query-client";
import { getDesktopDaemonStatus, shouldUseDesktopDaemon } from "@/desktop/daemon/desktop-daemon";

const DESKTOP_DAEMON_SERVER_ID_QUERY_KEY = ["desktop-daemon-server-id"] as const;

interface DesktopDaemonServerIdResult {
  serverId: string | null;
}

async function loadDesktopDaemonServerId(): Promise<DesktopDaemonServerIdResult> {
  const status = await getDesktopDaemonStatus();
  const serverId = status.serverId.trim();
  return {
    serverId: serverId.length > 0 ? serverId : null,
  };
}

function localDaemonServerIdQueryOptions() {
  return {
    queryKey: DESKTOP_DAEMON_SERVER_ID_QUERY_KEY,
    queryFn: loadDesktopDaemonServerId,
    enabled: shouldUseDesktopDaemon(),
    staleTime: Infinity,
    gcTime: Infinity,
    refetchInterval: (activeQuery: { state: { data?: DesktopDaemonServerIdResult } }) =>
      activeQuery.state.data?.serverId ? false : 1000,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
    retry: false,
  } as const;
}

function useLocalDaemonServerIdQuery() {
  return useQuery(localDaemonServerIdQueryOptions());
}

export function useLocalDaemonServerId(): string | null {
  const isDesktopApp = shouldUseDesktopDaemon();
  const query = useLocalDaemonServerIdQuery();

  if (!isDesktopApp) {
    return null;
  }

  return query.data?.serverId ?? null;
}

export type LocalDaemonServerIdState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "resolved"; serverId: string | null };

function toLocalDaemonServerIdState(
  query: Pick<QueryObserverResult<DesktopDaemonServerIdResult>, "isError" | "isSuccess" | "data">,
): LocalDaemonServerIdState {
  if (!shouldUseDesktopDaemon()) {
    return { status: "resolved", serverId: null };
  }
  if (query.isError) {
    return { status: "error" };
  }
  if (query.isSuccess && query.data) {
    return { status: "resolved", serverId: query.data.serverId };
  }
  return { status: "loading" };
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
  const observer = new QueryObserver(queryClient, localDaemonServerIdQueryOptions());
  const release = observer.subscribe((result) => listener(toLocalDaemonServerIdState(result)));
  return {
    current: () => toLocalDaemonServerIdState(observer.getCurrentResult()),
    release,
  };
}

export function useIsLocalDaemon(serverId: string): boolean {
  const normalizedServerId = serverId.trim();
  const localServerId = useLocalDaemonServerId();

  if (localServerId === null || normalizedServerId.length === 0) {
    return false;
  }

  return localServerId === normalizedServerId;
}
