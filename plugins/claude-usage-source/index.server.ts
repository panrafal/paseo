import type { PluginServerContext } from "@getpaseo/plugin/server";
import { inputSchema } from "./shared/input.js";
import { killExitingReads } from "./server/claude-code.js";
import { discover, fetchUsage } from "./server/usage.js";

// Claude agents report the account's usage as they work. Claude Code is asked for it only when
// none has for this long.
const CLAUDE_USAGE_IDLE_MS = 60 * 60_000;

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "claude",
    label: "Claude",
    icon: "icon.svg",
    provider: "claude",
    providers: ["claude"],
    locatorEnvKeys: ["CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR"],
    cacheTtlMs: CLAUDE_USAGE_IDLE_MS,
    observationTtlMs: CLAUDE_USAGE_IDLE_MS,
    input: inputSchema,
    discover: (scope) => discover(scope),
    fetch: (input) => fetchUsage(inputSchema.parse(input)),
  });
  return killExitingReads;
}
