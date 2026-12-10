import type { PaseoApi } from "@getpaseo/client";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import type { PluginHostAppearance, PluginHostSummary } from "@getpaseo/plugin/client";
import { resolveHostBadgeDisplay, resolveHostIcon, type HostAppearance } from "@/hosts/appearance";
import { identityForeground, identityTint } from "@/styles/identity-colors";
import { createHostServerChannel, createServerPaseoApi } from "../server-channel";

export interface PluginHostsSource {
  getHosts(): readonly { serverId: string; label: string; appearance: HostAppearance }[];
  getSnapshot(serverId: string): {
    connectionStatus: PluginHostSummary["status"];
    client: DaemonClient | null;
  } | null;
  subscribeAll(listener: () => void): () => void;
  subscribeHostList(listener: () => void): () => void;
}

/** What host appearance resolves against besides the host's own settings. */
export interface PluginHostAppearanceSource {
  getColorScheme(): "light" | "dark";
  getMachineKind(serverId: string): string | null;
  /** The app's own local host. Pending until the app knows whether it has one. */
  getLocalHost(): { pending: true } | { pending: false; serverId: string | null };
  subscribe(listener: () => void): () => void;
}

function resolvePluginHostAppearance(
  serverId: string,
  appearance: HostAppearance,
  context: PluginHostAppearanceSource,
): PluginHostAppearance {
  const local = context.getLocalHost();
  const colorScheme = context.getColorScheme();
  const color = appearance.color;
  const badgeDisplay = resolveHostBadgeDisplay({
    appearance,
    isLocalHost: !local.pending && local.serverId === serverId,
    localHostResolutionPending: local.pending,
  });
  return {
    color,
    foreground: color === "none" ? null : identityForeground(color, colorScheme),
    tint: color === "none" ? null : identityTint(color, colorScheme),
    icon: resolveHostIcon({ appearance, detectedMachineKind: context.getMachineKind(serverId) }),
    // The default sidebar draws no badge while the local host is unresolved.
    badgeDisplay: badgeDisplay ?? "hidden",
  };
}

/** Each evaluated installation owns its borrowed server-anchored APIs and registry subscriptions. */
export function createPluginHosts(
  source: PluginHostsSource,
  appearance: PluginHostAppearanceSource,
  signal: AbortSignal,
) {
  const clients = new Map<string, { api: PaseoApi; lifetime: AbortController }>();
  const listeners = new Set<() => void>();
  let snapshot: readonly PluginHostSummary[] = [];

  function readHosts(): readonly PluginHostSummary[] {
    return source.getHosts().map((host) => ({
      serverId: host.serverId,
      label: host.label,
      status: source.getSnapshot(host.serverId)?.connectionStatus ?? "offline",
      appearance: resolvePluginHostAppearance(host.serverId, host.appearance, appearance),
    }));
  }

  function assertOnlineHost(serverId: string): void {
    if (signal.aborted) throw new Error("Plugin has stopped");
    if (!source.getHosts().some((host) => host.serverId === serverId)) {
      throw new Error(`Unknown Paseo host: ${serverId}`);
    }
    const host = source.getSnapshot(serverId);
    if (host?.connectionStatus !== "online" || !host.client) {
      throw new Error(`Paseo host is disconnected: ${serverId}`);
    }
  }

  function refresh() {
    const currentIds = new Set(source.getHosts().map((host) => host.serverId));
    for (const [serverId, entry] of clients) {
      if (!currentIds.has(serverId)) {
        clients.delete(serverId);
        entry.lifetime.abort();
      }
    }
    const next = readHosts();
    if (JSON.stringify(snapshot) === JSON.stringify(next)) return;
    snapshot = next;
    for (const listener of listeners) listener();
  }

  const unsubscribeRuntime = source.subscribeAll(refresh);
  const unsubscribeHosts = source.subscribeHostList(refresh);
  // Subscribing starts the appearance observations, so read the first snapshot after it.
  const unsubscribeAppearance = appearance.subscribe(refresh);
  snapshot = readHosts();

  function stop() {
    unsubscribeRuntime();
    unsubscribeHosts();
    unsubscribeAppearance();
    listeners.clear();
    for (const entry of clients.values()) entry.lifetime.abort();
    clients.clear();
  }

  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });

  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      if (signal.aborted) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getPaseoClient(serverId: string): PaseoApi {
      assertOnlineHost(serverId);
      const existing = clients.get(serverId);
      if (existing) return existing.api;
      const lifetime = new AbortController();
      const channel = createHostServerChannel(source, serverId);
      const api = createServerPaseoApi({
        channel,
        signal: lifetime.signal,
        requireOnline: true,
        onDispose: () => {
          if (clients.get(serverId)?.api === api) clients.delete(serverId);
        },
      });
      clients.set(serverId, { api, lifetime });
      return api;
    },
  };
}
