import { describe, expect, it } from "vitest";
import {
  buildNativeHistoryCommands,
  buildNativeShortcutCaptureCommands,
} from "./native-history-shortcuts";
import { createCoreRegistries } from "@/core-actions/internal/provider";
import { keyboardEventToComboString } from "./shortcut-string";

describe("native history shortcuts", () => {
  const context = {
    isMac: true,
    usesDesktopBindings: true,
    focusScope: "other",
    commandCenterOpen: false,
  } as const;

  it("only claims configured history keys while the registry permits them", () => {
    const { keybindings } = createCoreRegistries();
    keybindings.setOverrides({ "navigation-history-back": "Mod+ArrowLeft" });
    const bindings = keybindings.getBindings();
    const commands = buildNativeHistoryCommands(bindings, undefined, context, []);
    expect(commands.map((key) => [key.code, key.metaKey])).toEqual([["ArrowLeft", true]]);
    expect(
      buildNativeHistoryCommands(bindings, undefined, { ...context, commandCenterOpen: true }, []),
    ).toEqual([]);
    keybindings.dispose();
  });

  it("only claims a chord suffix when the registry is awaiting it", () => {
    const { keybindings } = createCoreRegistries();
    keybindings.setOverrides({ "navigation-history-back": "Cmd+K A" });
    const bindings = keybindings.getBindings();
    expect(buildNativeHistoryCommands(bindings, undefined, context, []).map((key) => key.code))
      .toEqual(["KeyK"]);
    const chord = { candidateIds: ["navigation-history-back"], step: 1 };
    expect(buildNativeHistoryCommands(bindings, chord, context, []).map((key) => key.code))
      .toEqual(["KeyA"]);
    keybindings.dispose();
  });

  it("captures modified hardware keys in the shared override format", () => {
    const command = buildNativeShortcutCaptureCommands().find(
      (key) =>
        key.code === "ArrowLeft" && key.metaKey && key.altKey && !key.ctrlKey && !key.shiftKey,
    );
    expect(command).toEqual({
      key: "ArrowLeft",
      code: "ArrowLeft",
      metaKey: true,
      altKey: true,
      ctrlKey: false,
      shiftKey: false,
      repeat: false,
    });
    expect(keyboardEventToComboString(command!)).toBe("Alt+Cmd+ArrowLeft");
  });
});
