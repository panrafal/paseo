import { afterEach, describe, expect, it } from "vitest";
import { useSessionStore } from "@/stores/session-store";
import { appHostAppearance } from "./appearance";

const HOST = "host-appearance";

afterEach(() => {
  useSessionStore.getState().clearSession(HOST);
});

describe("app host appearance", () => {
  it("reads machine kinds and notifies only when a host's server info changes", () => {
    const store = useSessionStore.getState();
    store.initializeSession(HOST, null);
    let notified = 0;
    const release = appHostAppearance.subscribe(() => notified++);

    expect(appHostAppearance.getLocalHost()).toEqual({ pending: false, serverId: null });
    expect(appHostAppearance.getMachineKind(HOST)).toBeNull();

    store.updateSessionServerInfo(HOST, {
      serverId: HOST,
      hostname: null,
      version: null,
      machineKind: "laptop",
    });
    expect(notified).toBe(1);
    expect(appHostAppearance.getMachineKind(HOST)).toBe("laptop");

    store.setProjects(HOST, []);
    expect(notified).toBe(1);

    release();
    store.updateSessionServerInfo(HOST, {
      serverId: HOST,
      hostname: null,
      version: null,
      machineKind: "cloud",
    });
    expect(notified).toBe(1);
  });
});
