import { describe, expect, it } from "vitest";
import { identityForeground, identityTint } from "@/styles/identity-colors";
import type { WorkspaceLabelHostSnapshot } from "@/workspace-labels";
import { selectPluginWorkspaceLabels } from "./workspace-labels";

const hostsById: Record<string, WorkspaceLabelHostSnapshot> = {
  home: {
    serverId: "home",
    labels: [
      { name: "Inbox", color: "sky" },
      { name: "Later", color: "amber" },
    ],
    status: "online",
    error: null,
  },
  remote: {
    serverId: "remote",
    labels: [{ name: "Inbox", color: "red" }],
    status: "online",
    error: null,
  },
  away: {
    serverId: "away",
    labels: [{ name: "Old", color: "teal" }],
    status: "offline",
    error: null,
  },
};

describe("selectPluginWorkspaceLabels", () => {
  it("lists every connected host's labels, each in its own host's color", () => {
    expect(selectPluginWorkspaceLabels({ hostsById, colorScheme: "dark" })).toEqual([
      {
        hostId: "home",
        name: "Inbox",
        color: "sky",
        foreground: identityForeground("sky", "dark"),
        tint: identityTint("sky", "dark"),
      },
      {
        hostId: "home",
        name: "Later",
        color: "amber",
        foreground: identityForeground("amber", "dark"),
        tint: identityTint("amber", "dark"),
      },
      {
        hostId: "remote",
        name: "Inbox",
        color: "red",
        foreground: identityForeground("red", "dark"),
        tint: identityTint("red", "dark"),
      },
    ]);
  });

  it("lists one host's catalog, kept while the host is offline", () => {
    expect(
      selectPluginWorkspaceLabels({ hostsById, colorScheme: "light", hostId: "away" }),
    ).toEqual([
      {
        hostId: "away",
        name: "Old",
        color: "teal",
        foreground: identityForeground("teal", "light"),
        tint: identityTint("teal", "light"),
      },
    ]);
    expect(
      selectPluginWorkspaceLabels({ hostsById, colorScheme: "light", hostId: "unknown" }),
    ).toEqual([]);
  });

  it("freezes what it hands plugins", () => {
    const labels = selectPluginWorkspaceLabels({ hostsById, colorScheme: "light" });

    expect(Object.isFrozen(labels)).toBe(true);
    expect(labels.every((label) => Object.isFrozen(label))).toBe(true);
  });
});
