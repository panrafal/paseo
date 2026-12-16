import { createPaseoApi } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { describe, expect, it } from "vitest";
import { createPluginReferenceApi } from "./reference-api.js";
import { createEntityRefs } from "./refs.js";

function hostApi(hostId: string) {
  return createPaseoApi(
    new DaemonClient({ url: `ws://${hostId}`, clientId: "test", reconnect: { enabled: false } }),
  );
}

function referenceApi() {
  const marked: string[] = [];
  const hosts = new Map([
    ["home", hostApi("home")],
    ["remote", hostApi("remote")],
  ]);
  function resolveHost(hostId: string) {
    const api = hosts.get(hostId);
    if (!api) throw new Error(`Unknown Paseo host: ${hostId}`);
    return api;
  }
  const paseo = createPluginReferenceApi({
    paseo: hostApi("home"),
    hostId: "home",
    resolveHost,
    readProject: () => null,
    navigation: {
      openWorkspace() {},
      openAgent() {},
      openTerminal() {},
      openProject() {},
    },
    async markWorkspaceUnread(hostId, workspaceId) {
      marked.push(`${hostId}/${workspaceId}`);
    },
  });
  return { paseo, marked };
}

describe("plugin workspace handles", () => {
  it("mark a workspace unread through the app on the ref's host", async () => {
    const { paseo, marked } = referenceApi();
    const refs = createEntityRefs();

    await paseo.workspaces.ref(refs.workspace("remote", "w1")).markUnread();
    await paseo.workspaces.ref("w2").markUnread();

    expect(marked).toEqual(["remote/w1", "home/w2"]);
  });
});
