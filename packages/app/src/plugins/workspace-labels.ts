import type { PluginWorkspaceLabel } from "@getpaseo/plugin/client";
import { useMemo, useSyncExternalStore } from "react";
import { activeColorScheme, type ColorScheme } from "@/appearance/color-scheme";
import { identityForeground, identityTint } from "@/styles/identity-colors";
import { useWorkspaceLabels, type WorkspaceLabelHostSnapshot } from "@/workspace-labels";

/**
 * Host label catalogs as plugins see them, colored the way a label chip is. Without a host,
 * every catalog of a connected host; with one, that host's catalog, which outlives a disconnect.
 */
export function selectPluginWorkspaceLabels(input: {
  hostsById: Readonly<Record<string, WorkspaceLabelHostSnapshot>>;
  colorScheme: ColorScheme;
  hostId?: string;
}): readonly PluginWorkspaceLabel[] {
  const { hostsById, colorScheme, hostId } = input;
  const hosts =
    hostId === undefined
      ? Object.values(hostsById).filter((host) => host.status === "online")
      : [hostsById[hostId]].filter((host) => host !== undefined);
  const labels = hosts.flatMap((host) =>
    host.labels.map((label) =>
      Object.freeze({
        hostId: host.serverId,
        name: label.name,
        color: label.color,
        foreground: identityForeground(label.color, colorScheme),
        tint: identityTint(label.color, colorScheme),
      }),
    ),
  );
  return Object.freeze(labels);
}

/**
 * The plugin `useWorkspaceLabels`. Every connected host's catalog is already observed: directory
 * sync attaches it whenever the host comes online, whatever the app is showing.
 */
export function usePluginWorkspaceLabels(hostId?: string): readonly PluginWorkspaceLabel[] {
  const hostsById = useWorkspaceLabels((state) => state.hosts);
  const colorScheme = useSyncExternalStore(
    activeColorScheme.subscribe,
    activeColorScheme.get,
    activeColorScheme.get,
  );
  return useMemo(
    () => selectPluginWorkspaceLabels({ hostsById, colorScheme, hostId }),
    [colorScheme, hostId, hostsById],
  );
}
