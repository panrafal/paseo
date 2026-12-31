import { useEffect } from "react";
import { useStore } from "zustand";
import type { ToastApi } from "@/components/toast-host";
import { useToast } from "@/contexts/toast-api-context";
import { queryClient } from "@/data/query-client";
import {
  DEFAULT_CLIENT_SETTINGS,
  loadAppSettingsFromStorage,
  persistAppSettings,
  type AppSettings,
} from "@/hooks/use-settings";
import { APP_SETTINGS_QUERY_KEY } from "@/hooks/use-settings/storage";
import { i18n } from "@/i18n/i18next";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { rememberTerminalCloseChoice } from "@/screens/workspace/terminals/remember-close-choice";
import { confirmDialog, confirmDialogWithRemember } from "@/utils/confirm-dialog";
import { showAgentArchivedToast } from "./internal/agent-archived-toast";
import { createWorkspaceTabClose, type BulkCloseScope } from "./internal/command";

export type { BulkCloseScope };

export interface WorkspacePendingTerminals {
  has(terminalId: string): boolean;
  cancel(terminalId: string): void;
}

export interface PendingTerminalsRegistry {
  register(workspaceKey: string, handler: WorkspacePendingTerminals): () => void;
  has(workspaceKey: string, terminalId: string): boolean;
  cancel(workspaceKey: string, terminalId: string): void;
}

export function createPendingTerminalsRegistry(): PendingTerminalsRegistry {
  const byWorkspace = new Map<string, WorkspacePendingTerminals>();
  return {
    register(workspaceKey, handler) {
      byWorkspace.set(workspaceKey, handler);
      return () => {
        if (byWorkspace.get(workspaceKey) === handler) {
          byWorkspace.delete(workspaceKey);
        }
      };
    },
    has: (workspaceKey, terminalId) => byWorkspace.get(workspaceKey)?.has(terminalId) ?? false,
    cancel(workspaceKey, terminalId) {
      byWorkspace.get(workspaceKey)?.cancel(terminalId);
    },
  };
}

const NO_CLOSING_TAB_IDS: ReadonlySet<string> = new Set();
const pendingTerminalsRegistry = createPendingTerminalsRegistry();
let appToast: ToastApi | null = null;

/** Registers a workspace's pending terminal creations so every tab/pane close cancels them. */
export const registerWorkspacePendingTerminals = pendingTerminalsRegistry.register;

function reportError(message: string): void {
  if (appToast) appToast.error(message);
  else console.warn("[workspaceTabClose]", message);
}

const workspaceTabClose = createWorkspaceTabClose({
  confirm: confirmDialog,
  confirmTerminalClose: async (input) => {
    const settings =
      queryClient.getQueryData<AppSettings>(APP_SETTINGS_QUERY_KEY) ??
      (await loadAppSettingsFromStorage().catch(() => DEFAULT_CLIENT_SETTINGS));
    if (!settings.confirmTerminalClose) return true;

    const { confirmed, remember } = await confirmDialogWithRemember({
      ...input,
      rememberLabel: i18n.t("workspace.tabs.confirmations.rememberChoice"),
      rememberConfirmLabel: i18n.t("workspace.tabs.confirmations.closeAndDontAskAgain"),
    });
    if (confirmed && remember) {
      await rememberTerminalCloseChoice({
        persist: () => persistAppSettings({ confirmTerminalClose: false }),
        onFailure: (error) => {
          console.error("[workspaceTabClose] Failed to save terminal close preference", { error });
          reportError(i18n.t("workspace.tabs.toasts.failedToSaveClosePreference"));
        },
      });
    }
    return confirmed;
  },
  reportWarning: (message) => {
    if (appToast) appToast.show(message, { variant: "warning" });
    else console.warn("[workspaceTabClose]", message);
  },
  reportError,
  getClient: (serverId) => getHostRuntimeStore().getClient(serverId),
  setAgentArchiveDesired: (serverId, agentId, desired, options) =>
    getHostRuntimeStore().setAgentArchiveDesired(serverId, agentId, desired, options),
  setAgentArchiveDesiredBatch: (items, options) =>
    getHostRuntimeStore().setAgentArchiveDesiredBatch(items, options),
  isAgentArchiving: (serverId, agentId) =>
    getHostRuntimeStore().isAgentArchiving(serverId, agentId),
  showAgentArchivedToast: (input) =>
    appToast ? showAgentArchivedToast(appToast, input) : () => {},
  pendingTerminals: pendingTerminalsRegistry,
  queryClient,
});

/**
 * Closing a workspace tab the way its close button does: the unsaved-work and destructive
 * prompts, then the teardown of what the tab owns. Callable from anywhere in the app.
 */
export const closeWorkspaceTab = workspaceTabClose.closeTab;
export const closeWorkspaceTabs = workspaceTabClose.closeTabs;
export const closeWorkspacePane = workspaceTabClose.closePane;
export const reopenClosedWorkspaceTab = workspaceTabClose.reopenClosedTab;

/** Tabs whose close is waiting on the user or the daemon. */
export function useClosingWorkspaceTabIds(workspaceKey: string | null): ReadonlySet<string> {
  return useStore(
    workspaceTabClose.closing,
    (state) => (workspaceKey ? state[workspaceKey] : undefined) ?? NO_CLOSING_TAB_IDS,
  );
}

/** Whether this workspace has at least one closed tab on its reopen stack. */
export function useCanReopenClosedWorkspaceTab(workspaceKey: string | null): boolean {
  return useStore(workspaceTabClose.closedTabs, (state) =>
    Boolean(workspaceKey && (state[workspaceKey]?.length ?? 0) > 0),
  );
}

/** Reads whether this workspace has a closed tab synchronously for shortcut dispatch. */
export function canReopenClosedWorkspaceTabNow(workspaceKey: string | null): boolean {
  if (!workspaceKey) return false;
  return (workspaceTabClose.closedTabs.getState()[workspaceKey]?.length ?? 0) > 0;
}

/** Shows close failures and undo prompts as app toasts. Mounted once, under the app's toast provider. */
export function WorkspaceTabCloseErrorToasts(): null {
  const toast = useToast();
  useEffect(() => {
    appToast = toast;
    return () => {
      appToast = null;
    };
  }, [toast]);
  return null;
}
