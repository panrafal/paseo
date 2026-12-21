import { describe, expect, it } from "vitest";
import type { AgentSnapshotPayload } from "@getpaseo/protocol/messages";
import { renderJson, type OutputOptions } from "../../output/index.js";
import { render } from "../../output/render.js";
import { renderTable } from "../../output/table.js";
import {
  buildAgentLsFetchOptions,
  listAgents,
  runLsCommandWithDeps,
  type AgentListSource,
  type AgentLsClient,
  type AgentLsDeps,
  type FetchAgentsOptions,
} from "./ls.js";

const daemonTarget = { kind: "endpoint" as const, host: "example.test:12345" };

// Agent 3 has one running background task plus two awaited agents; agent 1 comes from a daemon
// that predates the count.
const waitingOnByAgent = new Map([
  [3, 3],
  [2, 0],
]);

const plainOutput: OutputOptions = {
  format: "table",
  quiet: false,
  noHeaders: true,
  noColor: true,
};

function makeAgent(overrides: Partial<AgentListSource> = {}): AgentListSource {
  return {
    id: "agent-1234567890",
    title: "Fix login",
    provider: "claude",
    model: "claude-opus-5",
    effectiveThinkingOptionId: "high",
    status: "idle",
    cwd: "/tmp/project",
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    lastUserMessageAt: null,
    labels: { team: "platform", "paseo.worktree": "feature-auth" },
    ...overrides,
  };
}

class FakeAgentLsClient implements AgentLsClient {
  readonly requests: Array<FetchAgentsOptions | undefined> = [];
  closed = false;

  constructor(private readonly agents: AgentListSource[]) {}

  async fetchAgents(options?: FetchAgentsOptions) {
    this.requests.push(options);
    return {
      entries: this.agents.map((entry) => ({ agent: entry })),
      pageInfo: { nextCursor: null },
    };
  }

  async close() {
    this.closed = true;
  }
}

function depsFor(client: AgentLsClient): AgentLsDeps {
  return { connectToDaemon: async () => client };
}

function createPagingClient(): AgentLsClient {
  const daemonAgents: AgentSnapshotPayload[] = [3, 2, 1].map((n) => ({
    id: `${n}${n}${n}${n}${n}${n}${n}${n}-0000-4000-8000-000000000000`,
    provider: "codex",
    title: `agent ${n}`,
    status: "closed",
    archivedAt: null,
    cwd: "/tmp/project",
    createdAt: `2026-10-0${n}T00:00:00.000Z`,
    updatedAt: `2026-10-0${n}T02:00:00.000Z`,
    labels: n === 3 ? { bot: "worker", issue: "42" } : {},
    workspaceId: n === 3 ? "workspace-3" : undefined,
    model: null,
    lastUserMessageAt: n === 3 ? "2026-10-03T01:00:00.000Z" : null,
    backgroundWork: n === 3 ? { count: 2, runningCount: 1 } : undefined,
    waitingOn: waitingOnByAgent.get(n),
    currentModeId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    capabilities: {
      supportsStreaming: true,
      supportsSessionPersistence: true,
      supportsDynamicModes: false,
      supportsMcpServers: true,
      supportsReasoningStream: true,
      supportsToolInvocations: true,
    },
  }));

  // The fake daemon pages two agents at a time, newest first by the requested key
  // (updated_at by default), and agent 1 is updated right after the first page is served.
  const fetchAgents = async (options?: {
    sort?: { key: string }[];
    page?: { cursor?: string };
  }) => {
    const key: "createdAt" | "updatedAt" =
      options?.sort?.[0]?.key === "created_at" ? "createdAt" : "updatedAt";
    const cursor = options?.page?.cursor;
    const ordered = daemonAgents
      .filter((agent) => cursor === undefined || agent[key] < cursor)
      .sort((left, right) => right[key].localeCompare(left[key]));
    const page = ordered.slice(0, 2);
    const hasMore = ordered.length > 2;
    if (cursor === undefined) {
      daemonAgents[2]!.updatedAt = "2026-10-09T00:00:00.000Z";
    }
    return {
      entries: page.map((agent) => ({ agent })),
      pageInfo: { nextCursor: hasMore ? page[page.length - 1]![key] : null },
    };
  };
  return { fetchAgents, close: async () => {} };
}

describe("buildAgentLsFetchOptions", () => {
  it("fetches active agents by default", () => {
    expect(buildAgentLsFetchOptions({})).toEqual({
      scope: "active",
    });
  });

  it("keeps label and thinking filters within the active scope", () => {
    expect(
      buildAgentLsFetchOptions({
        label: ["surface=workspace"],
        thinking: " medium ",
      }),
    ).toEqual({
      scope: "active",
      filter: {
        labels: { surface: "workspace" },
        thinkingOptionId: "medium",
      },
    });
  });

  it("preserves empty values and punctuation in repeated label filters", () => {
    const options = buildAgentLsFetchOptions({ label: ["tag=v=1,rc", "empty="] });
    expect(options.filter?.labels).toEqual({ tag: "v=1,rc", empty: "" });
  });

  it("asks the daemon for internal agents only with --internal", () => {
    expect(buildAgentLsFetchOptions({ background: true, global: true })).toEqual({
      filter: { includeBackground: true },
    });
  });

  it("fetches global non-archived agents for -g", () => {
    expect(buildAgentLsFetchOptions({ global: true })).toEqual({});
  });

  it("includes archived and background agents with -a", () => {
    expect(buildAgentLsFetchOptions({ all: true })).toEqual({
      filter: {
        includeArchived: true,
        includeBackground: true,
      },
    });
  });

  it("fetches all global agents for -a -g", () => {
    expect(buildAgentLsFetchOptions({ all: true, global: true })).toEqual({
      filter: {
        includeArchived: true,
        includeBackground: true,
      },
    });
  });

  it("applies filters to global queries", () => {
    expect(
      buildAgentLsFetchOptions({
        global: true,
        label: ["surface=workspace"],
        thinking: " medium ",
      }),
    ).toEqual({
      filter: {
        labels: { surface: "workspace" },
        thinkingOptionId: "medium",
      },
    });
  });
});

describe("runLsCommand", () => {
  it.each(["team", "=blue", "  =blue"])(
    "rejects the whole listing when a label filter is malformed (%j)",
    async (label) => {
      await expect(
        listAgents({ daemonTarget, label: ["bot=worker", label] }, async () =>
          createPagingClient(),
        ),
      ).rejects.toMatchObject({ code: "INVALID_LABEL", message: `Invalid label format: ${label}` });
    },
  );

  it("includes agent snapshot metadata in JSON listings", async () => {
    const result = await listAgents({ daemonTarget, global: true }, async () =>
      createPagingClient(),
    );
    const rows = JSON.parse(render(result, { format: "json" }));

    expect(rows).toMatchObject([
      {
        name: "agent 3",
        labels: { bot: "worker", issue: "42" },
        workspaceId: "workspace-3",
        createdAt: "2026-10-03T00:00:00.000Z",
        updatedAt: "2026-10-03T02:00:00.000Z",
        lastUserMessageAt: "2026-10-03T01:00:00.000Z",
        archivedAt: null,
        backgroundWork: { count: 2, runningCount: 1 },
        waitingOn: 3,
        status: "closed",
      },
      { name: "agent 2", labels: {}, workspaceId: null, lastUserMessageAt: null, waitingOn: 0 },
      { name: "agent 1", labels: {}, workspaceId: null },
    ]);
    expect(rows[1]).not.toHaveProperty("backgroundWork");
    // A daemon that predates the count sends none, and the listing does not invent one.
    expect(rows[2]).not.toHaveProperty("waitingOn");
  });

  it("lists agents on every page, including one updated during the listing", async () => {
    const result = await listAgents({ daemonTarget, all: true, global: true }, async () =>
      createPagingClient(),
    );

    expect(result.data.map((item) => item.name)).toEqual(["agent 3", "agent 2", "agent 1"]);
  });

  it("marks background and archived agents only for inclusive listings", async () => {
    const client = createPagingClient();
    const fetchAgents: typeof client.fetchAgents = async (options) => {
      const page = await client.fetchAgents(options);
      return {
        ...page,
        entries: page.entries.map(({ agent }) => ({
          agent: {
            ...agent,
            status: agent.title === "agent 1" ? "idle" : agent.status,
            background: agent.title === "agent 2",
            archivedAt: agent.title === "agent 1" ? "2026-10-10T00:00:00.000Z" : null,
          },
        })),
      };
    };
    const connect = async () => ({ ...client, fetchAgents });

    const inclusive = await listAgents({ daemonTarget, all: true, global: true }, connect);
    const rows = render(inclusive, { noColor: true }).split("\n");
    expect(rows[0]).toMatch(/BACKGROUND\s+ARCHIVED\s*$/);
    expect(rows.slice(1).map((row) => row.trim().split(/\s+/).slice(-2))).toEqual([
      ["-", "yes"],
      ["-", "-"],
      ["yes", "-"],
    ]);

    const background = await listAgents({ daemonTarget, background: true, global: true }, connect);
    expect(render(background, { noColor: true })).toMatch(/BACKGROUND\s+ARCHIVED/);

    const ordinary = await listAgents({ daemonTarget, global: true }, connect);
    expect(render(ordinary, { noColor: true })).not.toMatch(/BACKGROUND|ARCHIVED/);
  });
});

describe("agent ls", () => {
  it("includes labels in structured output but not in the table", async () => {
    const client = new FakeAgentLsClient([makeAgent()]);

    const result = await runLsCommandWithDeps({ daemonTarget, global: true }, depsFor(client));

    expect(client.closed).toBe(true);
    expect(result.data).toEqual([
      expect.objectContaining({
        id: "agent-1234567890",
        shortId: "agent-1",
        name: "Fix login",
        provider: "claude/claude-opus-5",
        thinking: "high",
        status: "idle",
        cwd: "/tmp/project",
        labels: { team: "platform", "paseo.worktree": "feature-auth" },
      }),
    ]);

    const json = JSON.parse(renderJson(result, plainOutput));
    expect(json[0].labels).toEqual({ team: "platform", "paseo.worktree": "feature-auth" });

    const table = renderTable(result, plainOutput);
    expect(table).toContain("Fix login");
    expect(table).not.toContain("platform");
  });

  it("filters by label on the host and again on the returned agents", async () => {
    const client = new FakeAgentLsClient([
      makeAgent(),
      makeAgent({ id: "agent-0987654321", title: "Docs", labels: { team: "docs" } }),
    ]);

    const result = await runLsCommandWithDeps(
      { daemonTarget, label: ["team=platform"] },
      depsFor(client),
    );

    expect(client.requests).toEqual([
      {
        scope: "active",
        filter: { labels: { team: "platform" } },
        sort: [{ key: "created_at", direction: "desc" }],
        page: { limit: 200 },
      },
    ]);
    expect(result.data.map((item) => item.id)).toEqual(["agent-1234567890"]);
  });
});
