import { activeColorScheme } from "@/appearance/color-scheme";
import {
  observeLocalDaemonServerIdState,
  type LocalDaemonServerIdState,
} from "@/hooks/use-is-local-daemon";
import { useSessionStore, type SessionState } from "@/stores/session-store";

type Sessions = Readonly<Record<string, SessionState | undefined>>;
import type { PluginHostAppearanceSource } from "./index";

type ServerInfos = ReadonlyMap<string, unknown>;

function serverInfos(sessions: Sessions): ServerInfos {
  return new Map(
    Object.entries(sessions).map(([serverId, session]) => [serverId, session?.serverInfo]),
  );
}

function sameServerInfos(left: ServerInfos, sessions: Sessions): boolean {
  const serverIds = Object.keys(sessions);
  return (
    serverIds.length === left.size &&
    serverIds.every((serverId) => left.get(serverId) === sessions[serverId]?.serverInfo)
  );
}

/**
 * The app's facts behind host appearance. Shared by every installation; the observations run
 * while any installation subscribes.
 */
function createAppHostAppearance(): PluginHostAppearanceSource {
  const listeners = new Set<() => void>();
  let localHost: LocalDaemonServerIdState = { status: "loading" };
  let release: (() => void) | null = null;
  function notify() {
    for (const listener of listeners) listener();
  }
  function start() {
    const local = observeLocalDaemonServerIdState((state) => {
      localHost = state;
      notify();
    });
    localHost = local.current();
    // The session store changes on every agent update; machine kinds ride on server info only.
    let infos = serverInfos(useSessionStore.getState().sessions);
    const releaseSessions = useSessionStore.subscribe((state) => {
      if (sameServerInfos(infos, state.sessions)) return;
      infos = serverInfos(state.sessions);
      notify();
    });
    const releaseColorScheme = activeColorScheme.subscribe(notify);
    release = () => {
      local.release();
      releaseSessions();
      releaseColorScheme();
    };
  }
  return {
    getColorScheme: activeColorScheme.get,
    getMachineKind: (serverId) =>
      useSessionStore.getState().sessions[serverId]?.serverInfo?.machineKind ?? null,
    getLocalHost: () =>
      localHost.status === "resolved"
        ? { pending: false, serverId: localHost.serverId }
        : { pending: true },
    subscribe(listener) {
      listeners.add(listener);
      if (!release) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && release) {
          release();
          release = null;
        }
      };
    },
  };
}

export const appHostAppearance = createAppHostAppearance();
