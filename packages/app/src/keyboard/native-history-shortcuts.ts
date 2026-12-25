import type { ActiveScopes } from "@/actions";
import type { EffectiveKeybinding, RegistryChordState } from "./internal/keybinding-registry";
import type { KeyboardShortcutContext, KeyboardShortcutInput } from "./internal/key-event";
import { evaluateWhen } from "./internal/when";
import { parseShortcutString, SHORTCUT_KEY_NAMES, type KeyCombo } from "./shortcut-string";

function commandForCombo(combo: KeyCombo): KeyboardShortcutInput {
  return {
    key: combo.key ?? combo.code,
    code: combo.code,
    ctrlKey: combo.ctrl === true,
    metaKey: combo.meta === true || combo.mod === true,
    altKey: combo.alt === true,
    shiftKey: combo.shift === true,
    repeat: false,
  };
}

export function buildNativeHistoryCommands(
  bindings: readonly EffectiveKeybinding[],
  chord: RegistryChordState | undefined,
  context: KeyboardShortcutContext,
  activeScopes: ActiveScopes,
): KeyboardShortcutInput[] {
  const step = chord?.step ?? 0;
  const activeBindings = bindings.filter(
    (binding) =>
      binding.actionId.startsWith("paseo/navigation.history.") &&
      (step === 0 || chord?.candidateIds.includes(binding.id)) &&
      evaluateWhen(binding.when, context, activeScopes),
  );
  return activeBindings.flatMap((binding) => {
    const combo = binding.parsedChord[step];
    return combo ? [commandForCombo(combo)] : [];
  });
}

export function buildNativeShortcutCaptureCommands(): KeyboardShortcutInput[] {
  const commands: KeyboardShortcutInput[] = [];
  for (const key of SHORTCUT_KEY_NAMES) {
    if (key === "Digit") continue;
    const command = commandForCombo(parseShortcutString(key));
    for (let modifiers = 0; modifiers < 16; modifiers++) {
      commands.push({
        ...command,
        ctrlKey: Boolean(modifiers & 1),
        altKey: Boolean(modifiers & 2),
        metaKey: Boolean(modifiers & 4),
        shiftKey: Boolean(modifiers & 8),
      });
    }
  }
  return commands;
}
