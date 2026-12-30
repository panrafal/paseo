import {
  buildAgentAttentionNotificationPayload,
  findLatestPermissionRequest,
  truncateNotificationText,
  type AgentAttentionNotificationPayload,
  type AgentAttentionReason,
} from "@getpaseo/protocol/agent-attention-notification";
import type { NotifyRequest, NotifyResponse } from "@getpaseo/protocol/notify";
import type { AgentAttentionEvent, AgentManager, ManagedAgent } from "./agent/agent-manager.js";
import type { AgentProvider } from "./agent/agent-sdk-types.js";
import type { AgentStorage } from "./agent/agent-storage.js";
import type { PushPayload } from "./push/push-service.js";
import type { ClientPresenceState } from "./agent-attention-policy.js";

export type AgentAttentionParams =
  | (AgentAttentionEvent & { notification?: never; urgent?: never })
  | {
      agentId: string;
      provider: AgentProvider;
      reason: "notify";
      notification: AgentAttentionNotificationPayload;
      urgent?: boolean;
    };

export type NotifyHandler = (request: NotifyRequest) => Promise<NotifyResponse["payload"]>;

export interface NotificationClientState extends ClientPresenceState {
  /** Absent or null when the client did not say. */
  deviceType?: "web" | "mobile" | null;
}

/**
 * A message an agent sends on purpose must not be missed: it goes to the phones too, unless the
 * client that shows it is a desktop or web app the user has on screen.
 */
export function shouldPushBesideInApp(
  reason: AgentAttentionReason,
  recipient: NotificationClientState,
): boolean {
  return reason === "notify" && !(recipient.appVisible && recipient.deviceType === "web");
}

interface AttentionNotificationInput {
  params: AgentAttentionParams;
  agent: ManagedAgent | null;
  agentManager: Pick<AgentManager, "getLastAssistantMessage">;
  serverId: string;
}

export async function resolveAgentAttentionNotification({
  params,
  agent,
  agentManager,
  serverId,
}: AttentionNotificationInput): Promise<AgentAttentionNotificationPayload | null> {
  if (params.reason === "notify") return params.notification;
  if (!agent?.workspaceId) return null;
  const assistantMessage =
    params.reason === "finished" && params.finishedTurnId !== undefined
      ? await agentManager.getLastAssistantMessage(params.agentId, params.finishedTurnId)
      : null;
  return buildAgentAttentionNotificationPayload({
    reason: params.reason,
    serverId,
    workspaceId: agent.workspaceId,
    agentId: params.agentId,
    assistantMessage,
    permissionRequest: findLatestPermissionRequest(agent.pendingPermissions),
  });
}

interface NotifyAgentInput {
  request: NotifyRequest;
  agentManager: Pick<AgentManager, "getAgent">;
  agentStorage: Pick<AgentStorage, "get">;
  serverId: string;
  broadcastAttention: (params: AgentAttentionParams) => Promise<void>;
}

export async function notifyAgent({
  request,
  agentManager,
  agentStorage,
  serverId,
  broadcastAttention,
}: NotifyAgentInput): Promise<NotifyResponse["payload"]> {
  const { requestId, agentId } = request;
  const agent = agentManager.getAgent(agentId);
  const stored = await agentStorage.get(agentId);
  const sender = agent ?? stored;
  if (!sender) return { requestId, agentId, error: `Agent not found: ${agentId}` };
  if (!sender.workspaceId)
    return { requestId, agentId, error: `Agent has no workspace: ${agentId}` };

  const title = stored?.title ?? agent?.config.title;
  const notification: AgentAttentionNotificationPayload = {
    title: request.title ?? (title?.trim() || "Agent message"),
    body: request.message,
    data: { serverId, workspaceId: sender.workspaceId, agentId, reason: "notify" },
  };
  await broadcastAttention({
    agentId,
    provider: sender.provider,
    reason: "notify",
    notification,
    urgent: request.urgent,
  });
  return { requestId, agentId, error: null };
}

interface AttentionPushInput {
  notification: Pick<PushPayload, "title" | "body" | "data">;
  urgent: boolean | undefined;
}

export function buildAttentionPushPayload({
  notification,
  urgent,
}: AttentionPushInput): PushPayload {
  const options: Pick<PushPayload, "priority" | "channelId" | "interruptionLevel"> = urgent
    ? { priority: "high", channelId: "urgent", interruptionLevel: "time-sensitive" }
    : {};
  return {
    ...notification,
    title: truncateNotificationText(notification.title),
    body: truncateNotificationText(notification.body),
    ...options,
  };
}
