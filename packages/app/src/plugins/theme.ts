import type { PluginTheme } from "@getpaseo/plugin";
import type { Theme } from "@/styles/theme";

export function toPluginTheme(theme: Theme): PluginTheme {
  return {
    colorScheme: theme.colorScheme,
    colors: {
      surface0: theme.colors.surface0,
      surface1: theme.colors.surface1,
      surface2: theme.colors.surface2,
      border: theme.colors.border,
      foreground: theme.colors.foreground,
      foregroundMuted: theme.colors.foregroundMuted,
      accent: theme.colors.accent,
      accentForeground: theme.colors.accentForeground,
      statusSuccess: theme.colors.statusSuccess,
      statusWarning: theme.colors.statusWarning,
      statusDanger: theme.colors.statusDanger,
      surfaceSidebar: theme.colors.surfaceSidebar,
      surfaceSidebarHover: theme.colors.surfaceSidebarHover,
      surfaceSidebarSelected: theme.colors.surfaceSidebarSelected,
      foregroundExtraMuted: theme.colors.foregroundExtraMuted,
      foregroundSidebarHover: theme.colors.foregroundSidebarHover,
      foregroundSidebarSelected: theme.colors.foregroundSidebarSelected,
      statusDotSuccess: theme.colors.statusDotSuccess,
      statusDotWarning: theme.colors.statusDotWarning,
      statusDotDanger: theme.colors.statusDotDanger,
      statusDotRunning: theme.colors.statusDotRunning,
    },
  };
}
