import { afterEach, describe, expect, it, vi } from "vitest";
import type { DesktopEditorBridge } from "@/desktop/host";
import {
  hasDesktopDefaultAppBridge,
  openInDesktopDefaultApp,
  selectDesktopOpenTargets,
} from "./desktop-open-targets";

const vscode = {
  id: "vscode",
  label: "VS Code",
  kind: "editor" as const,
  icon: { kind: "symbol" as const, name: "terminal" as const },
  remoteDestinationKinds: ["ssh"] as const,
};

const finder = {
  id: "finder",
  label: "Finder",
  kind: "file-manager" as const,
  icon: { kind: "symbol" as const, name: "folder" as const },
  remoteDestinationKinds: [] as const,
};

const cachedTargets = [vscode, finder];

describe("selectDesktopOpenTargets", () => {
  it("hides cached targets when listing is unavailable", () => {
    expect(
      selectDesktopOpenTargets({
        execution: null,
        targets: cachedTargets,
      }),
    ).toEqual([]);
  });

  it("returns cached targets when listing is available", () => {
    expect(
      selectDesktopOpenTargets({
        execution: { kind: "local" },
        targets: cachedTargets,
      }),
    ).toEqual(cachedTargets);
  });

  it("offers only remote-capable targets when the daemon is reached through an authority", () => {
    expect(
      selectDesktopOpenTargets({
        execution: { kind: "remote", destination: { kind: "ssh", host: "dev" } },
        targets: cachedTargets,
      }),
    ).toEqual([vscode]);
  });

  it("still reports remote-capable targets while no authority is configured", () => {
    // The setup entry may only be offered when an editor that could use it is installed.
    expect(
      selectDesktopOpenTargets({
        execution: { kind: "remote-unconfigured" },
        targets: cachedTargets,
      }),
    ).toEqual([vscode]);
    expect(
      selectDesktopOpenTargets({
        execution: { kind: "remote-unconfigured" },
        targets: [finder],
      }),
    ).toEqual([]);
  });
});

describe("opening a file in the desktop default app", () => {
  afterEach(() => vi.unstubAllGlobals());

  function installDesktopEditorBridge(editor: DesktopEditorBridge) {
    vi.stubGlobal("window", { paseoDesktop: { editor } });
  }

  it("is unavailable on a desktop host that predates it", () => {
    installDesktopEditorBridge({ listTargets: async () => [], openTarget: async () => {} });

    expect(hasDesktopDefaultAppBridge()).toBe(false);
  });

  it("hands the path to the desktop host", async () => {
    const opened: string[] = [];
    installDesktopEditorBridge({
      openDefaultApp: async ({ path }) => {
        opened.push(path);
      },
    });

    expect(hasDesktopDefaultAppBridge()).toBe(true);
    await openInDesktopDefaultApp("/repo/report.csv");

    expect(opened).toEqual(["/repo/report.csv"]);
  });
});
