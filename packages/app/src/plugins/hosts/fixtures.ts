import type { PluginHostAppearanceSource } from "./index";

/** A settable appearance source for tests. */
export function createTestHostAppearance(): PluginHostAppearanceSource & {
  colorScheme: "light" | "dark";
  machineKinds: Map<string, string | null>;
  localHost: ReturnType<PluginHostAppearanceSource["getLocalHost"]>;
  publish(): void;
  readonly subscribers: number;
} {
  const listeners = new Set<() => void>();
  return {
    colorScheme: "light",
    machineKinds: new Map(),
    localHost: { pending: false, serverId: null },
    getColorScheme() {
      return this.colorScheme;
    },
    getMachineKind(serverId) {
      return this.machineKinds.get(serverId) ?? null;
    },
    getLocalHost() {
      return this.localHost;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish() {
      for (const listener of listeners) listener();
    },
    get subscribers() {
      return listeners.size;
    },
  };
}
