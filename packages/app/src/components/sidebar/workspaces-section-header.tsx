import type { LucideIcon } from "lucide-react-native";
import CircleDashed from "lucide-react-native/icons/circle-dashed";
import Folder from "lucide-react-native/icons/folder";
import List from "lucide-react-native/icons/list";
import Search from "lucide-react-native/icons/search";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { ToolbarButton } from "@/components/ui/pane-content-toolbar";
import { useShortcutKeys } from "@/keyboard";
import { useSidebarNavItems } from "@/sidebar-nav";
import { useKeyboardShortcutsStore } from "@/stores/keyboard-shortcuts-store";
import { nextSidebarGroupMode, useSidebarViewStore } from "@/stores/sidebar-view-store";
import type { Theme } from "@/styles/theme";
import { SidebarPresetsMenu } from "./presets/menu";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import {
  SIDEBAR_DISPLAY_MENU_TRIGGER_SIZE,
  SidebarDisplayPreferencesMenu,
} from "@/components/sidebar/display-preferences/menu";
import { sectionActionSlot } from "@/components/sidebar/sidebar-metrics";
import { SidebarSectionHeader } from "@/components/sidebar/sidebar-section-header";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useSidebarCollapsedSectionsStore } from "@/stores/sidebar-collapsed-sections-store";

/**
 * The Workspaces section header. It carries the display menu, which is the way back out of a
 * filter, so a list that a filter emptied still shows it. `ruled` is false when nothing sits
 * above it in the list and the nav separator already draws the line; `peek` is as on
 * `SidebarSectionHeader`.
 */
export function WorkspacesSectionHeader({
  ruled,
  peek,
  onBeforeSearch,
}: {
  ruled: boolean;
  peek: boolean;
  onBeforeSearch?: () => void;
}) {
  const isCompact = useIsCompactFormFactor();
  const collapsed = useSidebarCollapsedSectionsStore((state) => state.collapsedWorkspaces);
  const toggle = useSidebarCollapsedSectionsStore((state) => state.toggleWorkspacesCollapsed);
  const { t } = useTranslation();
  const [headerWidth, setHeaderWidth] = useState(0);
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    setHeaderWidth(event.nativeEvent.layout.width);
  }, []);
  return (
    <View onLayout={handleLayout}>
      <SidebarSectionHeader
        title="Workspaces"
        collapsed={collapsed}
        onToggle={toggle}
        ruled={ruled}
        showRule={false}
        peek={peek}
        testID="sidebar-workspaces-section-header"
        actions={
          <>
            <SidebarSearchAction onBeforeNavigate={onBeforeSearch} />
            <Tooltip delayDuration={300}>
              <TooltipTrigger asChild>
                <View>
                  <SidebarPresetsMenu showLabel={headerWidth >= 300} />
                </View>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="center" offset={8}>
                <Text style={styles.tooltipText}>{t("sidebar.presets.trigger")}</Text>
              </TooltipContent>
            </Tooltip>
            <SidebarGroupingToggle />
            {isCompact ? null : displayMenuAction}
          </>
        }
      />
    </View>
  );
}

function DisplayMenuAction() {
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        <View style={styles.railSlot}>
          <SidebarDisplayPreferencesMenu />
        </View>
      </TooltipTrigger>
      <TooltipContent side="bottom" align="center" offset={8}>
        <Text style={styles.tooltipText}>Display preferences</Text>
      </TooltipContent>
    </Tooltip>
  );
}

const displayMenuAction = <DisplayMenuAction />;

interface WorkspacesSectionIconActionProps {
  icon: LucideIcon;
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  testID: string;
  iconTestID?: string;
  shortcutKeys?: ReturnType<typeof useShortcutKeys>;
}

function WorkspacesSectionIconAction({
  icon: Icon,
  label,
  accessibilityLabel = label,
  onPress,
  testID,
  iconTestID,
  shortcutKeys,
}: WorkspacesSectionIconActionProps) {
  const ThemedIcon = useMemo(() => withUnistyles(Icon), [Icon]);
  const tooltip = useMemo(() => <Text style={styles.tooltipText}>{label}</Text>, [label]);
  return (
    <ToolbarButton
      label={accessibilityLabel}
      tooltip={tooltip}
      shortcut={shortcutKeys}
      onPress={onPress}
      testID={testID}
    >
      <ThemedIcon size={14} uniProps={foregroundMutedColorMapping} testID={iconTestID} />
    </ToolbarButton>
  );
}

function SidebarSearchAction({ onBeforeNavigate }: { onBeforeNavigate?: () => void }) {
  const { t } = useTranslation();
  const { items } = useSidebarNavItems("header");
  const shortcutKeys = useShortcutKeys("paseo/command-center.toggle");
  const setCommandCenterOpen = useKeyboardShortcutsStore((state) => state.setCommandCenterOpen);
  const handlePress = useCallback(() => {
    onBeforeNavigate?.();
    setCommandCenterOpen(true);
  }, [onBeforeNavigate, setCommandCenterOpen]);
  const isVisible = items.some(
    (item) => item.kind === "builtin" && item.id === "search" && item.visible,
  );

  if (!isVisible) return null;

  return (
    <WorkspacesSectionIconAction
      icon={Search}
      label={t("sidebar.sections.search")}
      onPress={handlePress}
      testID="sidebar-command-center-search"
      shortcutKeys={shortcutKeys}
    />
  );
}

const foregroundMutedColorMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });

const GROUPING_ICONS = { project: Folder, status: CircleDashed, none: List };

function SidebarGroupingToggle() {
  const { t } = useTranslation();
  const shortcutKeys = useShortcutKeys("paseo/sidebar.grouping.cycle");
  const groupMode = useSidebarViewStore((state) => state.groupMode);
  const setGroupMode = useSidebarViewStore((state) => state.setGroupMode);
  const targetMode = nextSidebarGroupMode(groupMode);
  const currentModeLabel = t(`sidebar.display.grouping.${groupMode}`);
  const label = t("sidebar.display.grouping.currentLabel", {
    current: currentModeLabel,
  });
  const accessibilityLabel = t("sidebar.display.grouping.toggleLabel", {
    current: currentModeLabel,
  });
  const Icon = GROUPING_ICONS[groupMode];
  const handlePress = useCallback(() => setGroupMode(targetMode), [setGroupMode, targetMode]);

  return (
    <WorkspacesSectionIconAction
      icon={Icon}
      label={label}
      accessibilityLabel={accessibilityLabel}
      onPress={handlePress}
      testID="sidebar-grouping-toggle"
      iconTestID={`sidebar-grouping-toggle-icon-${groupMode}`}
      shortcutKeys={shortcutKeys}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  railSlot: sectionActionSlot(SIDEBAR_DISPLAY_MENU_TRIGGER_SIZE),
  tooltipText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.popoverForeground,
  },
}));
