import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@getpaseo/protocol/notification-preferences";
import { createWorkspaceRuntimeStore } from "./workspace-runtime-store/index.js";
import { SessionDelivery } from "./session/owned-subscriptions/index.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server as HTTPServer } from "http";
import type pino from "pino";
import type { AgentManager } from "./agent/agent-manager.js";
import type { AgentStorage } from "./agent/agent-storage.js";
import type { DownloadTokenStore } from "./file-download/token-store.js";
import type { DaemonConfigStore } from "./daemon-config-store.js";
import type { CheckoutDiffManager } from "./checkout-diff-manager.js";
import { asInternals, createStub } from "./test-utils/class-mocks.js";
import {
  asScheduleService,
  createProviderSnapshotManagerStub,
} from "./test-utils/session-stubs.js";
import { createPushNotifications, type PushNotifications, type PushPayload } from "./push/index.js";
import {
  OWNER_PUSH_AUTH,
  RecordingPushNotifications,
} from "./test-utils/recording-push-notifications.js";
import type { WorkspaceAutoName } from "./workspace-auto-name.js";
import { notifyAgent, type AgentAttentionParams } from "./notify.js";

const WORKSPACE_ID = "workspace-1";

const wsModuleMock = vi.hoisted(() => {
  class MockWebSocketServer {
    readonly handlers = new Map<string, (...args: unknown[]) => void>();

    on(event: string, handler: (...args: unknown[]) => void) {
      this.handlers.set(event, handler);
      return this;
    }

    close() {
      // no-op
    }
  }

  return { MockWebSocketServer };
});

vi.mock("ws", () => ({
  WebSocketServer: wsModuleMock.MockWebSocketServer,
}));

vi.mock("./session.js", () => ({
  Session: function Session() {
    return {};
  },
}));

import { createTestServerAuth, createTestServerResources } from "./test-utils/session-stubs.js";
import { VoiceAssistantWebSocketServer } from "./websocket-server.js";

interface WebSocketServerInternals {
  sessions: Map<unknown, unknown>;
  broadcastAgentAttention(params: AgentAttentionParams): Promise<void>;
}

function createLogger() {
  const logger = {
    child: vi.fn(() => logger),
    trace: vi.fn(),
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  return logger;
}

function createWorkspaceAutoNameStub(): WorkspaceAutoName {
  return createStub<WorkspaceAutoName>({
    scheduleForWorktree: () => {},
    scheduleForDirectory: () => {},
  });
}

function createServer(
  agentManagerOverrides?: Record<string, unknown>,
  customPush?: PushNotifications,
) {
  const pushNotifications = new RecordingPushNotifications();
  const agentManager = {
    subscribe: vi.fn(() => () => {}),
    onStop: () => () => {},
    setQueuedFollowUpHook: vi.fn(),
    releasePendingTurnClaim: vi.fn(),
    setAgentAttentionCallback: vi.fn(),
    getAgent: vi.fn(() => ({ workspaceId: WORKSPACE_ID, pendingPermissions: new Map() })),
    getLastAssistantMessage: vi.fn(async () => null),
    getMetricsSnapshot: vi.fn(() => ({
      total: 0,
      byLifecycle: {},
      withActiveForegroundTurn: 0,
      timelineStats: {
        totalItems: 0,
        maxItemsPerAgent: 0,
      },
    })),
    ...agentManagerOverrides,
  };
  const daemonConfigStore = {
    onApply: vi.fn(() => () => {}),
    onChange: vi.fn(() => () => {}),
  };

  const serverResources = createTestServerResources();
  const server = new VoiceAssistantWebSocketServer(
    createStub<HTTPServer>({}),
    createStub<pino.Logger>(createLogger()),
    "srv-test",
    createStub<AgentManager>(agentManager),
    createStub<AgentStorage>({ onRecordChange: () => () => {} }),
    createStub<DownloadTokenStore>({}),
    "/tmp/paseo-test",
    createStub<DaemonConfigStore>(daemonConfigStore),
    null,
    { allowedOrigins: new Set(), ...serverResources },
    createWorkspaceAutoNameStub(),
    createWorkspaceRuntimeStore(),
    createTestServerAuth({ database: serverResources.database }),
    undefined,
    undefined,
    undefined,
    "1.2.3-test",
    undefined,
    undefined,
    undefined,
    asScheduleService(),
    createStub<CheckoutDiffManager>({
      subscribe: vi.fn(),
      scheduleRefreshForCwd: vi.fn(),
      getMetrics: vi.fn(() => ({
        checkoutDiffTargetCount: 0,
        checkoutDiffSubscriptionCount: 0,
        checkoutDiffWatcherCount: 0,
        checkoutDiffFallbackRefreshTargetCount: 0,
      })),
      dispose: vi.fn(),
    }),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    createProviderSnapshotManagerStub().manager,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    customPush ?? pushNotifications,
  );

  return { server, agentManager, pushNotifications };
}

function createOpenSocket() {
  return {
    readyState: 1,
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn(),
    once: vi.fn(),
  };
}

function createSessionWithActivity(
  activity: {
    deviceType: "web" | "mobile";
    focusedAgentId: string | null;
    lastActivityAt: Date;
    appVisible: boolean;
    appVisibilityChangedAt?: Date;
  } | null,
  subscribed = true,
  supportsAgentWorkspace = true,
) {
  return {
    getClientActivity: vi.fn(() => activity),
    supports: () => false,
    supportsForSource: () => false,
    supportsAgentWorkspaceForSource: vi.fn(async () => supportsAgentWorkspace),
    subscribesToAgent: vi.fn(async () => subscribed),
  };
}

function connectClient(
  server: VoiceAssistantWebSocketServer,
  activity: {
    deviceType: "web" | "mobile";
    focusedAgentId: string | null;
    lastActivityAt: Date;
    appVisible: boolean;
    appVisibilityChangedAt?: Date;
  } | null,
  options: {
    subscribed?: boolean;
    supportsAgentWorkspace?: boolean;
    mayReceive?: boolean;
    actsFor?: Record<string, unknown>;
  } = {},
) {
  const ws = createOpenSocket();
  const delivery = new SessionDelivery(() => {});
  delivery.attach(ws, false);
  asInternals<WebSocketServerInternals>(server).sessions.set(ws, {
    kind: "trusted",
    accountId: "owner",
    viaSessionId: null,
    session: {
      ...createSessionWithActivity(
        activity,
        options.subscribed ?? true,
        options.supportsAgentWorkspace ?? true,
      ),
      delivery,
      getSessionId: () => "session-test",
      wantsSourceNotification: () => true,
      mayReceive: () => options.mayReceive ?? true,
    },
    clientId: "client-test",
    appVersion: null,
    connectionLogger: createLogger(),
    sockets: new Set([ws]),
    externalDisconnectCleanupTimeout: null,
    ...options.actsFor,
  });
  return ws;
}

function readAttentionRequiredMessage(ws: ReturnType<typeof createOpenSocket>) {
  const rawMessage = ws.send.mock.calls[0]?.[0];
  expect(typeof rawMessage).toBe("string");
  if (typeof rawMessage !== "string") throw new Error("Expected string WebSocket frame");
  const message = JSON.parse(rawMessage);
  expect(message.type).toBe("session");
  expect(message.message.type).toBe("agent_stream");
  expect(message.message.payload.event.type).toBe("attention_required");
  return message.message.payload.event;
}

describe("VoiceAssistantWebSocketServer notification payloads", () => {
  it.each([
    {
      deviceType: "web",
      appVisible: true,
      focusedAgentId: null,
      urgent: undefined,
      push: false,
      inApp: true,
    },
    {
      deviceType: "mobile",
      appVisible: true,
      focusedAgentId: null,
      urgent: undefined,
      push: true,
      inApp: true,
    },
    {
      deviceType: "mobile",
      appVisible: false,
      focusedAgentId: "agent-1",
      urgent: undefined,
      push: true,
      inApp: true,
    },
    {
      deviceType: "web",
      appVisible: false,
      focusedAgentId: null,
      urgent: undefined,
      push: true,
      inApp: true,
    },
    {
      deviceType: "web",
      appVisible: true,
      focusedAgentId: "agent-1",
      urgent: undefined,
      push: false,
      inApp: false,
    },
    {
      deviceType: "mobile",
      appVisible: true,
      focusedAgentId: "agent-1",
      urgent: undefined,
      push: false,
      inApp: false,
    },
    {
      deviceType: "web",
      appVisible: true,
      focusedAgentId: "agent-1",
      urgent: true,
      push: true,
      inApp: true,
    },
    {
      deviceType: "mobile",
      appVisible: true,
      focusedAgentId: "agent-1",
      urgent: true,
      push: true,
      inApp: true,
    },
  ] as const)(
    "routes notify for $deviceType (visible: $appVisible, focused: $focusedAgentId, urgent: $urgent)",
    async ({ deviceType, appVisible, focusedAgentId, urgent, push, inApp }) => {
      const { server, agentManager, pushNotifications } = createServer({
        getAgent: () => ({
          provider: "claude",
          workspaceId: WORKSPACE_ID,
          config: { title: "Bot" },
        }),
      });
      const older = connectClient(server, {
        deviceType: "web",
        appVisible: true,
        focusedAgentId: null,
        lastActivityAt: new Date(Date.now() - 60_000),
      });
      const latest = connectClient(server, {
        deviceType,
        appVisible,
        focusedAgentId,
        lastActivityAt: new Date(Date.now() - 1000),
      });
      await notifyAgent({
        request: {
          type: "agent.notify.request",
          requestId: "notify-1",
          agentId: "agent-1",
          message: "Review needed",
          urgent,
        },
        agentManager: createStub<AgentManager>(agentManager),
        agentStorage: createStub<AgentStorage>({ get: async () => null }),
        serverId: "srv-test",
        broadcastAttention: (params) =>
          asInternals<WebSocketServerInternals>(server).broadcastAgentAttention(params),
      });
      expect(pushNotifications.sent).toHaveLength(push ? 1 : 0);
      expect(readAttentionRequiredMessage(older).shouldNotify).toBe(false);
      expect(readAttentionRequiredMessage(latest)).toMatchObject({
        reason: "notify",
        shouldNotify: inApp,
        notification: { title: "Bot", body: "Review needed" },
      });
    },
  );

  it("caps long push text at 220 characters while preserving the full in-app text", async () => {
    const { server, agentManager, pushNotifications } = createServer({
      getAgent: () => ({ provider: "claude", workspaceId: WORKSPACE_ID, config: {} }),
    });
    const client = connectClient(server, {
      deviceType: "web",
      appVisible: true,
      focusedAgentId: null,
      lastActivityAt: new Date(),
    });
    await notifyAgent({
      request: {
        type: "agent.notify.request",
        requestId: "notify-1",
        agentId: "agent-1",
        message: "a".repeat(5000),
        title: "b".repeat(5000),
        urgent: true,
      },
      agentManager: createStub<AgentManager>(agentManager),
      agentStorage: createStub<AgentStorage>({ get: async () => null }),
      serverId: "srv-test",
      broadcastAttention: (params) =>
        asInternals<WebSocketServerInternals>(server).broadcastAgentAttention(params),
    });
    expect(pushNotifications.sent).toEqual([
      {
        title: "b".repeat(217) + "...",
        body: "a".repeat(217) + "...",
        data: {
          serverId: "srv-test",
          workspaceId: "workspace-1",
          agentId: "agent-1",
          reason: "notify",
        },
        priority: "high",
        channelId: "urgent",
        interruptionLevel: "time-sensitive",
      },
    ]);
    expect(readAttentionRequiredMessage(client)).toMatchObject({
      shouldNotify: true,
      notification: { title: "b".repeat(5000), body: "a".repeat(5000) },
    });
  });

  it("urgent notify reaches push and the latest focused client for an internal delegated agent", async () => {
    const { server, agentManager, pushNotifications } = createServer({
      getAgent: () => ({
        id: "child-agent",
        provider: "claude",
        workspaceId: WORKSPACE_ID,
        config: { title: "Original title" },
        internal: true,
        labels: { parentAgentId: "parent-agent" },
        pendingPermissions: new Map(),
      }),
    });
    const older = connectClient(server, {
      deviceType: "web",
      focusedAgentId: null,
      appVisible: true,
      lastActivityAt: new Date(Date.now() - 1000),
    });
    const latest = connectClient(server, {
      deviceType: "web",
      focusedAgentId: "child-agent",
      appVisible: true,
      lastActivityAt: new Date(),
    });
    const response = await notifyAgent({
      request: {
        type: "agent.notify.request",
        requestId: "notify-1",
        agentId: "child-agent",
        message: "Build failed\nPlease review",
        urgent: true,
      },
      agentManager: createStub<AgentManager>(agentManager),
      agentStorage: createStub<AgentStorage>({ get: async () => ({ title: "Renamed bot" }) }),
      serverId: "srv-test",
      broadcastAttention: (params) =>
        asInternals<WebSocketServerInternals>(server).broadcastAgentAttention(params),
    });
    expect(response).toEqual({ requestId: "notify-1", agentId: "child-agent", error: null });
    expect(pushNotifications.sent).toEqual([
      {
        title: "Renamed bot",
        body: "Build failed\nPlease review",
        data: {
          serverId: "srv-test",
          workspaceId: "workspace-1",
          agentId: "child-agent",
          reason: "notify",
        },
        priority: "high",
        channelId: "urgent",
        interruptionLevel: "time-sensitive",
      },
    ]);
    expect(readAttentionRequiredMessage(older).shouldNotify).toBe(false);
    expect(readAttentionRequiredMessage(latest)).toMatchObject({
      reason: "notify",
      shouldNotify: true,
      notification: { title: "Renamed bot", body: "Build failed\nPlease review" },
    });
    expect(agentManager.getLastAssistantMessage).not.toHaveBeenCalled();
  });

  it.each([
    { title: "Custom title", expected: "Custom title" },
    { title: undefined, expected: "Agent message" },
  ])(
    "uses notify title $expected and pushes without active clients",
    async ({ title, expected }) => {
      const { server, agentManager, pushNotifications } = createServer({
        getAgent: () => ({
          provider: "claude",
          workspaceId: WORKSPACE_ID,
          config: {},
          pendingPermissions: new Map(),
        }),
      });
      await notifyAgent({
        request: {
          type: "agent.notify.request",
          requestId: "notify-1",
          agentId: "agent-1",
          message: "Hello",
          title,
        },
        agentManager: createStub<AgentManager>(agentManager),
        agentStorage: createStub<AgentStorage>({ get: async () => null }),
        serverId: "srv-test",
        broadcastAttention: (params) =>
          asInternals<WebSocketServerInternals>(server).broadcastAgentAttention(params),
      });
      expect(pushNotifications.sent).toEqual([
        {
          title: expected,
          body: "Hello",
          data: {
            serverId: "srv-test",
            workspaceId: "workspace-1",
            agentId: "agent-1",
            reason: "notify",
          },
        },
      ]);
    },
  );

  it("rejects unknown agents without sending a notification", async () => {
    const { agentManager, pushNotifications } = createServer({ getAgent: () => null });
    const broadcastAttention = vi.fn();
    expect(
      await notifyAgent({
        request: {
          type: "agent.notify.request",
          requestId: "notify-1",
          agentId: "missing",
          message: "Hello",
        },
        agentManager: createStub<AgentManager>(agentManager),
        agentStorage: createStub<AgentStorage>({ get: async () => null }),
        serverId: "srv-test",
        broadcastAttention,
      }),
    ).toEqual({ requestId: "notify-1", agentId: "missing", error: "Agent not found: missing" });
    expect(broadcastAttention).not.toHaveBeenCalled();
    expect(pushNotifications.sent).toEqual([]);
  });

  it("notifies from an unloaded stored agent", async () => {
    const { server, agentManager, pushNotifications } = createServer({ getAgent: () => null });
    await notifyAgent({
      request: {
        type: "agent.notify.request",
        requestId: "notify-1",
        agentId: "stored-agent",
        message: "Hello",
      },
      agentManager: createStub<AgentManager>(agentManager),
      agentStorage: createStub<AgentStorage>({
        get: async () => ({ provider: "claude", workspaceId: "workspace-1", title: "Stored bot" }),
      }),
      serverId: "srv-test",
      broadcastAttention: (params) =>
        asInternals<WebSocketServerInternals>(server).broadcastAgentAttention(params),
    });
    expect(pushNotifications.sent).toEqual([
      {
        title: "Stored bot",
        body: "Hello",
        data: {
          serverId: "srv-test",
          workspaceId: "workspace-1",
          agentId: "stored-agent",
          reason: "notify",
        },
      },
    ]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("does not emit attention or include presence without an agent-directory subscription", async () => {
    const { server, pushNotifications } = createServer();
    const now = new Date();
    const unsubscribed = connectClient(
      server,
      {
        deviceType: "web",
        appVisible: true,
        focusedAgentId: "agent-1",
        lastActivityAt: now,
      },
      { subscribed: false },
    );

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-1",
      provider: "claude",
      reason: "finished",
      attentionTimestamp: new Date(),
    });

    expect(unsubscribed.send).not.toHaveBeenCalled();
    expect(pushNotifications.sent).toHaveLength(1);
  });

  it("does not emit agent_attention_required when session suppresses the agent workspace", async () => {
    const { server } = createServer();
    const unsupported = connectClient(
      server,
      {
        deviceType: "web",
        appVisible: true,
        focusedAgentId: "agent-1",
        lastActivityAt: new Date(),
      },
      { supportsAgentWorkspace: false },
    );

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-1",
      provider: "claude",
      reason: "finished",
      attentionTimestamp: new Date(),
    });

    expect(unsupported.send).not.toHaveBeenCalled();
  });

  it("ignores a legacy client whose session may not receive the event, though it has the agent focused", async () => {
    const { server, pushNotifications } = createServer();
    const outsider = connectClient(
      server,
      {
        deviceType: "web",
        appVisible: true,
        focusedAgentId: "agent-1",
        lastActivityAt: new Date(),
      },
      { mayReceive: false },
    );

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-1",
      provider: "claude",
      reason: "finished",
      attentionTimestamp: new Date(),
    });

    expect(outsider.send).not.toHaveBeenCalled();
    expect(pushNotifications.sent).toHaveLength(1);
  });

  it.each([
    ["a routed client", { viaSessionId: "session-that-ended" }],
    [
      "a plugin's client",
      {
        lifecycle: "ephemeral-plugin",
        pluginScope: "caller",
        parentSessionId: "session-that-ended",
      },
    ],
    [
      "a plugin's client that never said whom it acts for",
      { lifecycle: "ephemeral-plugin", pluginScope: "caller" },
    ],
  ])("tells nothing to %s once the login it acts with is gone", async (_name, actsFor) => {
    const { server, pushNotifications } = createServer();
    const orphan = connectClient(
      server,
      {
        deviceType: "web",
        appVisible: true,
        focusedAgentId: "agent-1",
        lastActivityAt: new Date(),
      },
      { actsFor },
    );

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-1",
      provider: "claude",
      reason: "finished",
      attentionTimestamp: new Date(),
    });

    expect(orphan.send).not.toHaveBeenCalled();
    expect(pushNotifications.sent).toHaveLength(1);
  });

  it("uses assistant preview text for push notifications with markdown removed", async () => {
    const getLastAssistantMessage = vi.fn(
      async () => "**Done**. Updated `README.md` and [link](https://example.com).",
    );
    const { server, pushNotifications } = createServer({
      getAgent: vi.fn(() => ({
        config: { title: null },
        cwd: "/tmp/worktree",
        workspaceId: WORKSPACE_ID,
        pendingPermissions: new Map(),
      })),
      getLastAssistantMessage,
    });

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-1",
      provider: "claude",
      reason: "finished",
      finishedTurnId: "turn-1",
      attentionTimestamp: new Date(),
    });

    expect(pushNotifications.sent).toEqual([
      {
        title: "Agent finished",
        body: "Done. Updated README.md and link.",
        data: {
          serverId: "srv-test",
          workspaceId: WORKSPACE_ID,
          agentId: "agent-1",
          reason: "finished",
        },
      },
    ]);
    expect(getLastAssistantMessage).toHaveBeenCalledWith("agent-1", "turn-1");
  });

  it("sends push notifications regardless of UI label presence", async () => {
    const getLastAssistantMessage = vi.fn(async () => "Done.");
    const { server, pushNotifications } = createServer({
      getAgent: vi.fn(() => ({
        config: { title: null },
        cwd: "/tmp/worktree",
        workspaceId: WORKSPACE_ID,
        labels: {},
        pendingPermissions: new Map(),
      })),
      getLastAssistantMessage,
    });

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-2",
      provider: "claude",
      reason: "finished",
      finishedTurnId: "turn-2",
      attentionTimestamp: new Date(),
    });

    expect(pushNotifications.sent).toHaveLength(1);
    expect(getLastAssistantMessage).toHaveBeenCalledWith("agent-2", "turn-2");
  });

  it("routes a hidden stale focused browser tab's notification to the present Electron web client", async () => {
    const { server, pushNotifications } = createServer();
    const nowMs = Date.now();
    const electronWs = connectClient(server, {
      deviceType: "web",
      appVisible: false,
      focusedAgentId: "agent-Y",
      lastActivityAt: new Date(nowMs - 5_000),
    });
    const firefoxWs = connectClient(server, {
      deviceType: "web",
      appVisible: false,
      focusedAgentId: "agent-X",
      lastActivityAt: new Date(nowMs - 300_000),
    });

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-X",
      provider: "claude",
      reason: "finished",
      attentionTimestamp: new Date(),
    });

    expect(readAttentionRequiredMessage(electronWs).shouldNotify).toBe(true);
    expect(readAttentionRequiredMessage(firefoxWs).shouldNotify).toBe(false);
    expect(pushNotifications.sent).toEqual([]);
  });

  it("pushes non-error attention when the only connected client has never sent a heartbeat", async () => {
    const { server, pushNotifications } = createServer();
    const ws = connectClient(server, null);

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-no-heartbeat",
      provider: "claude",
      reason: "finished",
      attentionTimestamp: new Date(),
    });

    expect(readAttentionRequiredMessage(ws).shouldNotify).toBe(false);
    expect(pushNotifications.sent).toHaveLength(1);
  });

  it("pushes error attention with agent error NotificationKind when the only connected client has never sent a heartbeat", async () => {
    const { server, pushNotifications } = createServer();
    const ws = connectClient(server, null);

    await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
      agentId: "agent-no-heartbeat",
      provider: "claude",
      reason: "error",
      attentionTimestamp: new Date(),
    });

    expect(readAttentionRequiredMessage(ws).shouldNotify).toBe(false);
    expect(pushNotifications.sentWithKind).toEqual([
      {
        payload: {
          title: "Agent needs attention",
          body: "Encountered an error.",
          data: {
            serverId: "srv-test",
            workspaceId: WORKSPACE_ID,
            agentId: "agent-no-heartbeat",
            reason: "error",
          },
        },
        kind: { kind: "agent", reason: "error" },
      },
    ]);
  });

  it("filters agent finished, permission, and error pushes per token preferences", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "paseo-ws-agent-prefs-"));
    try {
      const deliveries: Array<{ tokens: string[]; payload: PushPayload }> = [];
      const realPush = createPushNotifications({
        logger: createStub<pino.Logger>(createLogger()),
        filePath: path.join(home, "push-tokens.json"),
        deliver: async (tokens, payload) => {
          deliveries.push({ tokens, payload });
        },
      });
      // Phone A: explicit default preferences (permission: true, error: true, finished: false)
      realPush.renew({
        token: "ExponentPushToken[phone-default]",
        auth: OWNER_PUSH_AUTH,
        preferences: DEFAULT_NOTIFICATION_PREFERENCES,
      });
      // Phone B: finished enabled, error disabled
      realPush.renew({
        token: "ExponentPushToken[phone-finished-only]",
        auth: OWNER_PUSH_AUTH,
        preferences: {
          ...DEFAULT_NOTIFICATION_PREFERENCES,
          events: {
            ...DEFAULT_NOTIFICATION_PREFERENCES.events,
            agentPermission: false,
            agentError: false,
            agentFinished: true,
          },
        },
      });

      const { server } = createServer(undefined, realPush);

      await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
        agentId: "agent-1",
        provider: "claude",
        reason: "finished",
        attentionTimestamp: new Date(1_000),
      });
      await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
        agentId: "agent-1",
        provider: "claude",
        reason: "permission",
        attentionTimestamp: new Date(2_000),
      });
      await asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
        agentId: "agent-1",
        provider: "claude",
        reason: "error",
        attentionTimestamp: new Date(3_000),
      });

      expect(deliveries.map((d) => ({ tokens: d.tokens, reason: d.payload.data.reason }))).toEqual([
        { tokens: ["ExponentPushToken[phone-finished-only]"], reason: "finished" },
        { tokens: ["ExponentPushToken[phone-default]"], reason: "permission" },
        { tokens: ["ExponentPushToken[phone-default]"], reason: "error" },
      ]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it("notifies once while an agent's finish stays unread", async () => {
    const { server, pushNotifications } = createServer();
    const broadcast = (attentionTimestamp: Date) =>
      asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
        agentId: "agent-1",
        provider: "claude",
        reason: "finished",
        attentionTimestamp,
      });
    const firstUnreadFinish = new Date(1_000);

    await broadcast(firstUnreadFinish);
    await broadcast(firstUnreadFinish);
    await broadcast(firstUnreadFinish);
    expect(pushNotifications.sent).toHaveLength(1);

    // After the user reads the agent (or marks it unread), its next unread finish is new.
    await broadcast(new Date(2_000));
    expect(pushNotifications.sent).toHaveLength(2);
  });

  it("notifies a repeated finish when the user had the agent on screen for the first one", async () => {
    const { server, pushNotifications } = createServer();
    const activity = {
      deviceType: "web" as const,
      appVisible: true,
      focusedAgentId: "agent-1" as string | null,
      lastActivityAt: new Date(),
    };
    connectClient(server, activity);
    const unreadFinish = new Date(1_000);
    const broadcast = () =>
      asInternals<WebSocketServerInternals>(server).broadcastAgentAttention({
        agentId: "agent-1",
        provider: "claude",
        reason: "finished",
        attentionTimestamp: unreadFinish,
      });

    await broadcast();
    expect(pushNotifications.sent).toEqual([]);

    // The user leaves; the agent keeps finishing turns it starts on its own.
    activity.appVisible = false;
    activity.focusedAgentId = null;
    activity.lastActivityAt = new Date(Date.now() - 600_000);
    await broadcast();
    await broadcast();
    expect(pushNotifications.sent).toHaveLength(1);
  });
});
