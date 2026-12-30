import type { ReactElement } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Cloud from "lucide-react-native/icons/cloud";
import Computer from "lucide-react-native/icons/computer";
import Container from "lucide-react-native/icons/container";
import Cpu from "lucide-react-native/icons/cpu";
import Laptop from "lucide-react-native/icons/laptop";
import Monitor from "lucide-react-native/icons/monitor";
import PcCase from "lucide-react-native/icons/pc-case";
import Server from "lucide-react-native/icons/server";
import Terminal from "lucide-react-native/icons/terminal";
import { withUnistyles } from "react-native-unistyles";
import { DEFAULT_HOST_ICON, HOST_COLORS, type HostColor, type HostIcon } from "@/hosts/appearance";
import { densityIconProps, type DensityIconSize } from "@/styles/density";
import { identityForeground } from "@/styles/identity-colors";
import type { Theme } from "@/styles/theme";

const ThemedServer = withUnistyles(Server);
const ThemedLaptop = withUnistyles(Laptop);
const ThemedMonitor = withUnistyles(Monitor);
const ThemedComputer = withUnistyles(Computer);
const ThemedPcCase = withUnistyles(PcCase);
const ThemedCloud = withUnistyles(Cloud);
const ThemedContainer = withUnistyles(Container);
const ThemedCpu = withUnistyles(Cpu);
const ThemedTerminal = withUnistyles(Terminal);

const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const DENSITY_ICON_SIZES: readonly DensityIconSize[] = ["xs", "sm", "md", "lg"];

// One stable uniProps mapping per host color for the life of the module — a fresh identity on
// every render makes withUnistyles re-subscribe each pass. Reading `theme.colorScheme` inside the
// mapping keeps theme switches off React's render path.
const HOST_ICON_MAPPINGS: Record<HostColor, (theme: Theme) => { color: string }> = (() => {
  const byColor = {} as Record<HostColor, (theme: Theme) => { color: string }>;
  for (const color of HOST_COLORS) {
    byColor[color] =
      color === "none"
        ? mutedMapping
        : (theme: Theme) => ({ color: identityForeground(color, theme.colorScheme) });
  }
  return byColor;
})();

const DENSITY_HOST_ICON_MAPPINGS: Record<
  DensityIconSize,
  Record<HostColor, (theme: Theme, rt: { breakpoint?: string }) => { color: string; size: number }>
> = (() => {
  const bySize = {} as Record<
    DensityIconSize,
    Record<
      HostColor,
      (theme: Theme, rt: { breakpoint?: string }) => { color: string; size: number }
    >
  >;
  for (const densitySize of DENSITY_ICON_SIZES) {
    const byColor = {} as Record<
      HostColor,
      (theme: Theme, rt: { breakpoint?: string }) => { color: string; size: number }
    >;
    for (const color of HOST_COLORS) {
      byColor[color] = densityIconProps(densitySize, HOST_ICON_MAPPINGS[color]);
    }
    bySize[densitySize] = byColor;
  }
  return bySize;
})();

export function HostIconGlyph({
  icon = DEFAULT_HOST_ICON,
  color = "none",
  size = 16,
  densitySize,
  strokeWidth,
  style,
  foreground,
}: {
  icon?: HostIcon;
  color?: HostColor;
  size?: number;
  densitySize?: DensityIconSize;
  strokeWidth?: number;
  style?: StyleProp<ViewStyle>;
  /** Paints the glyph in this color instead of `color`'s, such as a plugin's own token. */
  foreground?: string;
}): ReactElement {
  const uniProps = densitySize
    ? DENSITY_HOST_ICON_MAPPINGS[densitySize][color]
    : HOST_ICON_MAPPINGS[color];
  // Omit the explicit size when Unistyles supplies the density size.
  const sizeProp = densitySize ? undefined : { size };
  // A prop wins over its mapping, but an explicit undefined would win too, so pass it only when set.
  const colorOverride = foreground === undefined ? null : { color: foreground };
  switch (icon) {
    case "laptop":
      return (
        <ThemedLaptop
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "desktop":
      return (
        <ThemedMonitor
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "mini":
      return (
        <ThemedComputer
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "workstation":
      return (
        <ThemedPcCase
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "cloud":
      return (
        <ThemedCloud
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "container":
      return (
        <ThemedContainer
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "board":
      return (
        <ThemedCpu
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "terminal":
      return (
        <ThemedTerminal
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
    case "server":
      return (
        <ThemedServer
          {...sizeProp}
          strokeWidth={strokeWidth}
          style={style}
          uniProps={uniProps}
          {...colorOverride}
        />
      );
  }
}
