import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { killExitingReads, readPlanUsage, type OpenClaudeQuery } from "./claude-code.js";

type QueryInput = Parameters<OpenClaudeQuery>[0];

const LOGIN = { command: "claude", home: "/home/alice", configDir: "/home/alice/work" };

/** An Agent SDK whose Claude Code process is a real child that exits when its input ends. */
function sdk(answers: { usage?: () => Promise<unknown>; script?: string } = {}) {
  const opened: QueryInput[] = [];
  const children: ChildProcess[] = [];
  const close = vi.fn();
  const open: OpenClaudeQuery = (input) => {
    opened.push(input);
    const child = input.options.spawnClaudeCodeProcess({
      command: process.execPath,
      args: ["-e", answers.script ?? "process.stdin.resume()"],
      cwd: input.options.cwd,
      env: { ...process.env },
      signal: new AbortController().signal,
    });
    children.push(child);
    void (async () => {
      for await (const _message of input.prompt) throw new Error("No prompt may be sent");
      child.stdin?.end();
    })();
    return {
      initializationResult: async () => ({ account: { subscriptionType: "Claude Max" } }),
      usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET:
        answers.usage ??
        (async () => ({ rate_limits_available: true, rate_limits: { five_hour: null } })),
      close,
    };
  };
  return { open, opened, children, close };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await killExitingReads();
});

describe("reading usage from Claude Code", () => {
  it("returns the plan and its limits without a prompt, tools, hooks or a saved session", async () => {
    const { open, opened } = sdk();
    expect(await readPlanUsage(LOGIN, open)).toEqual({
      subscription: "Claude Max",
      available: true,
      rateLimits: { five_hour: null },
    });
    expect(opened).toHaveLength(1);
    expect(opened[0]?.options).toMatchObject({
      pathToClaudeCodeExecutable: "claude",
      persistSession: false,
      tools: [],
      mcpServers: {},
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
    });
  });

  it("runs as the discovered login, whatever the daemon's own environment selects", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "daemon-key");
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "daemon-token");
    vi.stubEnv("CLAUDECODE", "1");
    vi.stubEnv("CLAUDE_CONFIG_DIR", "/home/daemon/.claude");
    const { open, opened } = sdk();
    await readPlanUsage(LOGIN, open);
    await readPlanUsage({ command: "claude", home: "/home/alice" }, open);
    const [custom, standard] = opened.map((input) => input.options.env);
    expect(custom?.CLAUDE_CONFIG_DIR).toBe("/home/alice/work");
    expect(standard).not.toHaveProperty("CLAUDE_CONFIG_DIR");
    for (const env of [custom, standard]) {
      expect(env).not.toHaveProperty("ANTHROPIC_API_KEY");
      expect(env).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
      expect(env).not.toHaveProperty("CLAUDECODE");
    }
  });

  it("lets Claude Code exit on its own, then removes its working directory", async () => {
    // Killing it could cut off a token refresh and log the user out.
    const { open, opened, children, close } = sdk({
      script: "process.stdin.resume().on('end', () => setTimeout(() => process.exit(7), 100))",
    });
    await readPlanUsage(LOGIN, open);
    expect(children[0]?.exitCode).toBeNull();
    await EventEmitter.once(children[0]!, "exit");
    expect([children[0]?.exitCode, children[0]?.signalCode]).toEqual([7, null]);
    await expect.poll(() => existsSync(opened[0]!.options.cwd)).toBe(false);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not kill Claude Code when the read fails, only when the plugin stops", async () => {
    const { open, opened, children } = sdk({
      usage: async () => Promise.reject(new Error("no usage")),
      script: "setInterval(() => {}, 1000)",
    });
    await expect(readPlanUsage(LOGIN, open)).rejects.toThrow("no usage");
    expect(children[0]?.killed).toBe(false);
    const exited = EventEmitter.once(children[0]!, "exit");
    await killExitingReads();
    await exited;
    expect(children[0]?.signalCode ?? children[0]?.exitCode).not.toBeNull();
    await expect.poll(() => existsSync(opened[0]!.options.cwd)).toBe(false);
  });

  it("rejects a reply it does not know", async () => {
    const { open } = sdk({ usage: async () => ({ renamed: true }) });
    await expect(readPlanUsage(LOGIN, open)).rejects.toThrow();
  });
});
