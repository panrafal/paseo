import { useEffect } from "react";
import { useStore } from "zustand";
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
import { createWorkspaceTabClose, type BulkCloseScope } from "./internal/command";

export type { BulkCloseScope };

const NO_CLOSING_TAB_IDS: ReadonlySet<string> = new Set();
let showError: ((message: string) => void) | null = null;

function reportError(message: string): void {
  if (showError) showError(message);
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
  reportError,
  getClient: (serverId) => getHostRuntimeStore().getClient(serverId),
  queryClient,
});

/**
 * Closing a workspace tab the way its close button does: the unsaved-work and destructive
 * prompts, then the teardown of what the tab owns. Callable from anywhere in the app.
 */
export const closeWorkspaceTab = workspaceTabClose.closeTab;
export const closeWorkspaceTabs = workspaceTabClose.closeTabs;
export const closeWorkspacePane = workspaceTabClose.closePane;

/** Tabs whose close is waiting on the user or the daemon. */
export function useClosingWorkspaceTabIds(workspaceKey: string | null): ReadonlySet<string> {
  return useStore(
    workspaceTabClose.closing,
    (state) => (workspaceKey ? state[workspaceKey] : undefined) ?? NO_CLOSING_TAB_IDS,
  );
}

/** Shows close failures as app toasts. Mounted once, under the app's toast provider. */
export function WorkspaceTabCloseErrorToasts(): null {
  const toast = useToast();
  useEffect(() => {
    showError = toast.error;
    return () => {
      showError = null;
    };
  }, [toast]);
  return null;
}
