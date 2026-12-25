import type { ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { UsageInput } from "../shared/input.js";

// Paseo never reads Claude Code's credentials or calls Anthropic with them. The login's account
// comes from Claude Code's own config file, and its usage from Claude Code itself, through the
// Agent SDK: Anthropic allows subscription logins only in Claude Code and its other native apps.

const READ_TIMEOUT_MS = 15_000;
// Long enough for Claude Code to finish an OAuth token refresh it started before the read ended.
const EXIT_GRACE_MS = 60_000;

const ClaudeConfigSchema = z.object({
  oauthAccount: z
    .object({
      accountUuid: z.string().min(1),
      organizationUuid: z.string().min(1),
      emailAddress: z.string().optional(),
    })
    .nullish(),
});

export interface ClaudeAccount {
  key: string;
  label?: string;
}

export type ClaudeLogin = Omit<UsageInput, "accountKey">;

/** The account Claude Code is signed in to, or null without a claude.ai login. */
export async function readClaudeAccount({
  home,
  configDir,
}: Pick<ClaudeLogin, "home" | "configDir">): Promise<ClaudeAccount | null> {
  let raw: string;
  try {
    raw = await readFile(join(configDir ?? home, ".claude.json"), "utf8");
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    // Claude Code rewrites this file often. Failing keeps the accounts of the last discovery,
    // where null would read as a logout.
    throw new Error("Claude Code's config file could not be parsed");
  }
  const account = ClaudeConfigSchema.safeParse(json).data?.oauthAccount;
  if (!account) return null;
  return {
    key: `${account.accountUuid}.${account.organizationUuid}`,
    ...(account.emailAddress ? { label: account.emailAddress } : {}),
  };
}

/** What Claude Code reports for the login. Both parts are parsed where they are used. */
export interface PlanUsage {
  /** The plan's name, such as "Claude Max". */
  subscription?: string;
  /** False when plan limits do not apply to the login, such as an API key. */
  available: boolean;
  rateLimits: unknown;
}

export type ReadPlanUsage = (login: ClaudeLogin) => Promise<PlanUsage>;

interface SpawnRequest {
  command: string;
  args: string[];
  cwd?: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
}

/** The part of the Agent SDK's `query()` this source uses. */
export type OpenClaudeQuery = (input: {
  prompt: AsyncIterable<never>;
  options: {
    pathToClaudeCodeExecutable: string;
    cwd: string;
    env: NodeJS.ProcessEnv;
    persistSession: boolean;
    tools: string[];
    mcpServers: Record<string, never>;
    strictMcpConfig: boolean;
    settingSources: string[];
    settings: { disableAllHooks: boolean };
    settingsDelivery: "argv";
    spawnClaudeCodeProcess: (request: SpawnRequest) => ChildProcess;
  };
}) => {
  initializationResult(): Promise<unknown>;
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(options: {
    skipBehaviors: boolean;
  }): Promise<unknown>;
  close(): void;
};

const InitializationSchema = z.object({
  account: z.object({ subscriptionType: z.string().optional() }).optional(),
});
const UsageResponseSchema = z.object({
  rate_limits_available: z.boolean(),
  rate_limits: z.unknown(),
});

// The daemon runs plugin bundles with its own module loader, so this resolves to the daemon's
// copy of the SDK. The name is not a literal in the call because the plugin compiler would then
// look for the package beside the plugin, where a packaged desktop app has none.
const AGENT_SDK = "@anthropic-ai/claude-agent-sdk";
const openAgentSdkQuery: OpenClaudeQuery = (input) =>
  (require(AGENT_SDK) as { query: OpenClaudeQuery }).query(input);

// Keys that would make Claude Code answer for another login than the one discovered, or refuse to
// start inside another session. Discovery skips providers that set the first group on purpose.
const REMOVED_ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_SECURESTORAGE_CONFIG_DIR",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SSE_PORT",
  "CLAUDE_AGENT_SDK_VERSION",
];

function loginEnv(login: ClaudeLogin): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of REMOVED_ENV_KEYS) delete env[key];
  env[process.platform === "win32" ? "USERPROFILE" : "HOME"] = login.home;
  if (login.configDir !== undefined) env.CLAUDE_CONFIG_DIR = login.configDir;
  if (login.secureStorageDir !== undefined)
    env.CLAUDE_SECURESTORAGE_CONFIG_DIR = login.secureStorageDir;
  return env;
}

/** Processes still exiting after their read ended. */
const exiting = new Set<() => Promise<void>>();

/**
 * Asks Claude Code for the plan usage behind its `/usage` command. It gets no prompt, so nothing
 * is sent to a model.
 */
export async function readPlanUsage(
  login: ClaudeLogin,
  openQuery: OpenClaudeQuery = openAgentSdkQuery,
): Promise<PlanUsage> {
  // Claude Code can leave files in its working directory at startup.
  const cwd = await mkdtemp(join(tmpdir(), "paseo-claude-usage-"));
  let child: ChildProcess | undefined;
  let query: ReturnType<OpenClaudeQuery> | undefined;
  let endInput!: () => void;
  const inputEnded = new Promise<void>((resolve) => {
    endInput = resolve;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    query = openQuery({
      prompt: {
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            await inputEnded;
            return { done: true, value: undefined };
          },
        }),
      },
      options: {
        pathToClaudeCodeExecutable: login.command,
        cwd,
        env: loginEnv(login),
        persistSession: false,
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: ["user"],
        settings: { disableAllHooks: true },
        settingsDelivery: "argv",
        spawnClaudeCodeProcess: (request) => {
          child = spawnProcess(request.command, request.args, {
            cwd: request.cwd,
            env: request.env,
            signal: request.signal,
            stdio: ["pipe", "pipe", "pipe"],
            // The arguments carry inline JSON, which cmd.exe would mangle.
            shell: false,
          });
          return child;
        },
      },
    });
    const answers = Promise.all([
      query.initializationResult(),
      query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    ]);
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("Claude Code did not report usage in time")),
        READ_TIMEOUT_MS,
      );
    });
    const [initialization, usage] = await Promise.race([answers, timeout]);
    const response = UsageResponseSchema.parse(usage);
    const subscription =
      InitializationSchema.safeParse(initialization).data?.account?.subscriptionType;
    return {
      ...(subscription ? { subscription } : {}),
      available: response.rate_limits_available,
      rateLimits: response.rate_limits,
    };
  } finally {
    clearTimeout(timer);
    endInput();
    retire({ query, child, cwd });
  }
}

/** Kills reads that are still exiting. Called when the plugin stops. */
export async function killExitingReads(): Promise<void> {
  await Promise.all([...exiting].map((kill) => kill()));
}

/**
 * Lets Claude Code exit on its own now that its input ended, and kills it only after a grace
 * period. It may be refreshing the login's OAuth token, and it saves the new refresh token after
 * the old one is revoked: killing it in between logs the user out.
 */
function retire({
  query,
  child,
  cwd,
}: {
  query: ReturnType<OpenClaudeQuery> | undefined;
  child: ChildProcess | undefined;
  cwd: string;
}): void {
  let finished: Promise<void> | undefined;
  const finish = (terminate: boolean): Promise<void> => {
    finished ??= (async () => {
      clearTimeout(graceTimer);
      child?.off("exit", onExit);
      try {
        if (terminate && child) await terminateProcess(child, "SIGTERM");
        query?.close();
      } finally {
        await rm(cwd, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      }
    })()
      .catch((error: unknown) => {
        console.warn({ err: error }, "Claude usage process cleanup failed");
      })
      .finally(() => {
        exiting.delete(kill);
      });
    return finished;
  };
  const kill = () => finish(true);
  const onExit = () => void finish(false);
  const graceTimer = setTimeout(() => void kill(), EXIT_GRACE_MS);
  graceTimer.unref();
  exiting.add(kill);
  // A process that never started has no pid and emits no exit.
  if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null)
    void finish(false);
  else child.once("exit", onExit);
}
