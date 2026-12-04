import { createPluginReferenceApi } from "@getpaseo/plugin/client/host";
import { router } from "expo-router";
import { i18n } from "@/i18n/i18next";
import { selectHostFeature } from "@/runtime/host-features";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import { usePanelStore } from "@/stores/panel-store";
import { useSessionStore } from "@/stores/session-store";
import { buildNewWorkspaceRoute } from "@/utils/host-routes";
import { markWorkspaceUnread } from "@/workspace/mark-unread";
import { createPluginHosts } from "../hosts";
import { appHostAppearance } from "../hosts/appearance";
import type { InstalledPlugin } from "../types";
import { createPluginClientStateSource } from "./source";

interface InstallationApi {
  paseo: ReturnType<typeof createPluginReferenceApi>;
  hosts: ReturnType<typeof createPluginHosts>;
}
// Registry presentation clones share the installation lifetime and its client pool.
const apis = new WeakMap<AbortSignal, InstallationApi>();

export function getPluginClientApi(plugin: InstalledPlugin): InstallationApi {
  const cached = apis.get(plugin.lifetime.signal);
  if (cached) return cached;
  const state = createPluginClientStateSource();
  const hosts = createPluginHosts(getHostRuntimeStore(), appHostAppearance, plugin.lifetime.signal);
  const paseo = createPluginReferenceApi({
    paseo: plugin.paseo,
    hostId: plugin.serverId,
    resolveHost: hosts.getPaseoClient,
    readProject: state.getProject,
    navigation: {
      openWorkspace(ref) {
        navigateToWorkspace({ serverId: ref.hostId, workspaceId: ref.id });
      },
      openAgent(ref) {
        const agent = state.getAgent(ref);
        if (!agent) throw new Error(i18n.t("sidebar.view.agentUnavailable"));
        navigateToWorkspace({
          serverId: ref.hostId,
          workspaceId: agent.workspace.id,
          target: { kind: "agent", agentId: ref.id },
        });
      },
      openTerminal(ref) {
        const terminal = state.getTerminal(ref);
        if (!terminal) throw new Error(i18n.t("sidebar.view.terminalUnavailable"));
        navigateToWorkspace({
          serverId: ref.hostId,
          workspaceId: terminal.workspace.id,
          target: { kind: "terminal", terminalId: ref.id },
        });
      },
      openProject(ref) {
        const project = state.getProject(ref);
        if (!project) throw new Error(i18n.t("sidebar.view.projectUnavailable"));
        usePanelStore.getState().showMobileAgent();
        router.push(
          buildNewWorkspaceRoute({
            serverId: ref.hostId,
            projectId: ref.id,
            sourceDirectory: project.rootPath,
            displayName: project.displayName,
          }),
        );
      },
    },
    async markWorkspaceUnread(hostId, workspaceId) {
      // COMPAT(workspaceMarkUnread): added in v0.5.0, remove gate after 2027-08-20.
      if (!selectHostFeature(useSessionStore.getState(), hostId, "workspaceMarkUnread"))
        throw new Error("Update the host to mark workspaces unread.");
      await markWorkspaceUnread(hostId, workspaceId);
    },
  });
  const api = { paseo, hosts };
  apis.set(plugin.lifetime.signal, api);
  return api;
}
