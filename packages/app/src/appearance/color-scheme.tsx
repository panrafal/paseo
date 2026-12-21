import { useEffect } from "react";
import { UnistylesRuntime, withUnistyles } from "react-native-unistyles";
import type { Theme } from "@/styles/theme";

export type ColorScheme = Theme["colorScheme"];

let reported: ColorScheme | null = null;
const listeners = new Set<() => void>();

/**
 * The active theme's color scheme, for values that are not styles, such as resolved colors handed
 * to plugins. Styles follow a theme switch without React. This store follows it through
 * `ColorSchemeReporter`, which also catches the light/dark flip of an adaptive theme that no
 * settings change announces.
 */
export const activeColorScheme = {
  get(): ColorScheme {
    return reported ?? UnistylesRuntime.getTheme().colorScheme;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

function Reporter({ colorScheme }: { colorScheme: ColorScheme }) {
  useEffect(() => {
    if (reported === colorScheme) return;
    reported = colorScheme;
    for (const listener of listeners) listener();
  }, [colorScheme]);
  return null;
}

const ThemedReporter = withUnistyles(Reporter);
const colorSchemeMapping = (theme: Theme) => ({ colorScheme: theme.colorScheme });

/** Feeds `activeColorScheme`. Mount once, under the applied appearance. */
export function ColorSchemeReporter() {
  return <ThemedReporter uniProps={colorSchemeMapping} />;
}
