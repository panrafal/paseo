export type {
  PluginHostProps,
  PluginHostNavigationActions,
  PluginTab,
  PluginPanelProps,
  PluginPanelParamsSchema,
  PluginWorkspacePanelParams,
  PluginAgentPanelParams,
  PluginFilePanelParams,
  PluginAgentPanelContribution,
  PluginFilePanelContribution,
  PluginFilePanelProps,
  PluginSurfaceProps,
  PluginScreenProps,
  PluginComposerPillPopoverProps,
  PluginPopoverProps,
  PluginScreenParams,
  PluginOpenScreenInput,
  PluginScreenLocation,
  PluginSidebarItemProps,
  PluginSidebarViewController,
  PluginSidebarViewProps,
  PluginSidebarViewContribution,
  PluginSidebarItemContribution,
  PluginComposerPillItemProps,
  PluginComposerPillItemContribution,
  PluginWorkspaceRowBadgeItemProps,
  PluginWorkspaceRowBadgeItemContribution,
  PluginIcon,
  PluginProviderIconProps,
  PluginPanelLocation,
  PluginOpenPanelOptions,
  PluginWorkspacePanelProps,
  PluginAgentPanelProps,
  PluginClientOpenPanelOptions,
  PluginClientContext,
  PluginClientContribution,
  PluginWorkspacePanelContribution,
  PluginSettingsScreenContribution,
  PluginSurfaceContribution,
  PluginScreenContribution,
  PluginScreenTitle,
  PluginSidebarContribution,
  PluginChatFooterItemProps,
  PluginChatFooterItemContribution,
  PluginCodeBlockContext,
  PluginCodeBlockRenderInput,
  PluginCodeBlockRendererContribution,
  PluginTimelineTransformerContribution,
  PluginTimelineItemProps,
  PluginTimelineRendererContribution,
  PluginCommandCapabilities,
  PluginGlobalCommandContext,
  PluginWorkspaceCommandContext,
  PluginAgentCommandContext,
  PluginCommandCenterActionItem,
  PluginCommandCenterItemContribution,
  PluginClientSlashCommandContribution,
  PluginMarkdownMatcherStyle,
  PluginMarkdownMatcherPressContext,
  PluginMarkdownMatcherContribution,
  SettingsState,
} from "./contracts.js";
export type {
  PluginNotificationOpenEvent,
  PluginNotificationOpenContext,
  PluginNotificationOpenHandler,
} from "./notifications.js";
export type {
  PluginButton,
  PluginButtonBehavior,
  PluginButtonContentProps,
  PluginButtonContext,
  PluginButtonIcon,
  PluginButtonIconProps,
  PluginButtonMenuEntry,
  PluginButtonRegistration,
  PluginComposerPillContribution,
  PluginHeaderButtonContribution,
} from "./buttons.js";
export type { PluginIconProps, PluginSerializableIcon, PluginSvgIcon } from "../icons.js";
export type {
  PluginFile,
  PluginFileBytesState,
  PluginFileEvent,
  PluginFileTextState,
  PluginFileUrlState,
  PluginFileWriteOptions,
} from "./file.js";
export {
  PluginFileConflictError,
  PluginFileDeletedError,
  useFileBytes,
  useFileText,
  useFileUrl,
} from "./file.js";
export { usePaseo } from "./paseo-context.js";
export {
  useAgent,
  useWorkspace,
  useProject,
  useTerminal,
  useWorkspaces,
  useAgents,
  useProjects,
  useTerminals,
} from "./client-state.js";
export { useComposer, useComposers } from "./composer.js";
export type {
  PluginComposer,
  PluginComposerAttachment,
  PluginComposerFocusOptions,
  PluginComposerItemContribution,
  PluginComposerItemProps,
  PluginComposerSelector,
} from "./composer.js";
export type {
  PluginActionContribution,
  PluginActionDeclined,
  PluginActionEvent,
  PluginActionHandler,
  PluginActionHandlerOptions,
  PluginActionScope,
  PluginActionScopeOptions,
  PluginKeybindingContribution,
  PluginKeybindingWhen,
} from "./actions.js";
export { useNewWorkspace } from "./new-workspace.js";
export type {
  PluginNewWorkspace,
  PluginNewWorkspaceItemContribution,
  PluginNewWorkspaceItemProps,
} from "./new-workspace.js";
export { useRpc, useSubscription, type PluginSubscriptionState } from "./rpc-context.js";
export type {
  PluginSubscribeOptions,
  PluginSubscriptionClosed,
  PluginSubscriptionHandle,
} from "../rpc.js";
import type { SettingsDefinition } from "../settings.js";
import type { SettingsState } from "./contracts.js";
import type { ZodType } from "zod";
export declare function useSettings<Schema extends ZodType>(
  definition: SettingsDefinition<Schema>,
): SettingsState<Schema>;

import type {
  PluginActionHandler,
  PluginActionHandlerOptions,
  PluginActionScope,
  PluginActionScopeOptions,
} from "./actions.js";
/**
 * Activates `name` while the component is mounted and `active` holds, inside the surface it is
 * mounted in. A keybinding with `when: { scope: name }` applies only while a scope of that name is
 * active, and the latest active scope wins. A scope inside an unfocused panel or under an open
 * dialog stays inactive. Returns `null` while inactive.
 */
export declare function useActionScope(
  name: string,
  options?: PluginActionScopeOptions,
): PluginActionScope | null;

/**
 * Takes `action` while the component is mounted and its scope is active. The handler in the latest
 * active scope runs first; when it declines, the next one does, then the action's `run`.
 */
export declare function useActionHandler(
  action: string,
  handler: PluginActionHandler,
  options?: PluginActionHandlerOptions,
): void;

/** The identity colors hosts, labels and generated project icons are drawn in. */
export type PluginIdentityColor =
  | "violet"
  | "sky"
  | "emerald"
  | "orange"
  | "pink"
  | "indigo"
  | "teal"
  | "red"
  | "amber"
  | "blue";

/** The device glyph of a host. Render it with `HostIcon` from `@getpaseo/plugin/client/ui`. */
export type PluginHostIconName =
  | "server"
  | "laptop"
  | "desktop"
  | "mini"
  | "workstation"
  | "cloud"
  | "container"
  | "board"
  | "terminal";

/** How the user set a host to look, resolved the way the default sidebar draws its host badge. */
export interface PluginHostAppearance {
  readonly color: "none" | PluginIdentityColor;
  /**
   * The host color for a glyph or label on the sidebar, for the current color scheme. Null when
   * `color` is "none"; use `theme.colors.foregroundMuted` then.
   */
  readonly foreground: string | null;
  /** A translucent ground in the host color for the current color scheme. Null for "none". */
  readonly tint: string | null;
  /** The chosen glyph, else the one the host's machine kind suggests, else "server". */
  readonly icon: PluginHostIconName;
  /**
   * The host's badge setting. "hidden" by default for the app's own local host and while the
   * app is still finding out which host that is; "name" by default for every other host.
   */
  readonly badgeDisplay: "name" | "icon" | "hidden";
}

/** Configured app host, including hosts that are currently disconnected. */
export interface PluginHostSummary {
  readonly serverId: string;
  readonly label: string;
  readonly status: "idle" | "connecting" | "online" | "offline" | "error";
  /** Undefined on apps that predate host appearance for plugins. */
  readonly appearance?: PluginHostAppearance;
}
/** Live configured hosts. Supplied by the app's client bundle loader. */
export declare function useHosts(): readonly PluginHostSummary[];

/** A label in a host's workspace label catalog, colored as the default sidebar draws its chip. */
export interface PluginWorkspaceLabel {
  readonly hostId: string;
  readonly name: string;
  readonly color: PluginIdentityColor;
  /** The color of the label's name, for the current color scheme. */
  readonly foreground: string;
  /** The translucent ground of the label's chip, for the current color scheme. */
  readonly tint: string;
}
/**
 * Live workspace label catalogs: every connected host's, or one host's. A workspace snapshot's
 * `labels` are names; look their colors up here on the workspace's own host, since two hosts
 * can give one name different colors. Supplied by the app's client bundle loader; undefined on
 * apps that predate it.
 */
export declare function useWorkspaceLabels(hostId?: string): readonly PluginWorkspaceLabel[];
/** Borrow an online host's API under this installation's lifetime. */
export declare function getPaseoClient(serverId: string): import("@getpaseo/client").PaseoApi;
/**
 * Open a URL using Paseo's unified link policy:
 * - HTTP(S) URLs open in the system browser
 * - custom app schemes (such as `vscode://` or `mailto:`) go through platform consent
 * - navigable `paseo://` links route inside Paseo
 * - blocked or malformed URLs are ignored
 */
export declare function openExternalUrl(url: string): Promise<void>;

export { defineTranslations, useTranslation } from "./translations.js";
export type { PluginI18n } from "./translations.js";
export type { PluginText, PluginMessage, PluginTranslations } from "../text.js";

export { useTabState } from "./tab.js";

export { PluginWorkspaceUnavailableError, useWorkspaceLayout } from "./workspace-layout.js";
export type {
  PluginWorkspaceLayout,
  PluginWorkspaceLayoutEvent,
  PluginWorkspaceLayoutState,
  PluginPane,
  PluginLayoutTab,
  PluginTabLocation,
  PluginPanelTarget,
  PluginPanelTargetParams,
  PluginTabPlacement,
  PluginOpenTabOptions,
} from "./workspace-layout.js";

export type { WorkspaceRef, AgentRef, ProjectRef, TerminalRef } from "../refs.js";
export type { Query, Group, GroupKey } from "./query.js";

export type { PluginPaseoApi, PluginProjectHandle, PluginTerminalHandle } from "./reference-api.js";
