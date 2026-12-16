import type { HostIconProps } from "@getpaseo/plugin/client/ui";
import type { ReactElement } from "react";
import { resolveHostIcon } from "@/hosts/appearance";
import { HostIconGlyph } from "@/hosts/host-icon-glyph";
import { useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";

/** The kit `HostIcon`: a host's device glyph, in the host's color unless `color` is given. */
export function HostIcon({ hostId, size = 16, color }: HostIconProps): ReactElement | null {
  const host = useHosts().find((candidate) => candidate.serverId === hostId);
  const machineKind = useSessionStore(
    (state) => state.sessions[hostId]?.serverInfo?.machineKind ?? null,
  );
  if (!host) return null;
  return (
    <HostIconGlyph
      icon={resolveHostIcon({ appearance: host.appearance, detectedMachineKind: machineKind })}
      color={host.appearance.color}
      size={size}
      foreground={color}
    />
  );
}
