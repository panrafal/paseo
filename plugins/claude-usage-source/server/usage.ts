import { homedir } from "node:os";
import { z } from "zod";
import {
  isWrapperLaunch,
  toneFromUsedPct,
  unavailable,
  usedPctOf,
  windowFromUsedPct,
  type UsageAccount,
  type UsageDetail,
  type UsageReport,
  type UsageScope,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";
import type { UsageInput } from "../shared/input.js";
import {
  readClaudeAccount,
  readPlanUsage,
  type ClaudeLogin,
  type ReadPlanUsage,
} from "./claude-code.js";

// After a failed read, Claude Code is not started again for this long unless the user refreshes.
const FAILED_READ_RETRY_MS = 15 * 60_000;

const ApiNumberSchema = z.coerce.number().finite();

const ClaudeUsageWindowSchema = z.object({
  utilization: ApiNumberSchema,
  resets_at: z.string().nullish(),
});

// Model- and surface-scoped weekly limits live in a `limits[]` array rather than a
// top-level `seven_day_<model>` key. Entries are validated one at a time (see
// scopedLimitsFromResponse) so a single malformed or newly-shaped entry cannot take down
// the windows that already parsed from the top-level keys.
const ClaudeScopeLabelSchema = z
  .object({ id: z.string().nullish(), display_name: z.string().nullish() })
  .nullish();

const ClaudeLimitSchema = z.object({
  kind: z.string(),
  percent: ApiNumberSchema.nullish(),
  resets_at: z.string().nullish(),
  scope: z.object({ model: ClaudeScopeLabelSchema, surface: ClaudeScopeLabelSchema }).nullish(),
});

const ClaudeUsageResponseSchema = z.object({
  five_hour: ClaudeUsageWindowSchema.nullish(),
  seven_day: ClaudeUsageWindowSchema.nullish(),
  seven_day_opus: ClaudeUsageWindowSchema.nullish(),
  seven_day_omelette: ClaudeUsageWindowSchema.nullish(),
  // Deliberately permissive: an additive section must never regress the top-level
  // windows, so shape validation happens per entry rather than here.
  limits: z.array(z.unknown()).nullish(),
  extra_usage: z
    .object({
      is_enabled: z.boolean().optional(),
      monthly_limit: ApiNumberSchema.nullish(),
      used_credits: ApiNumberSchema.nullish(),
      currency: z.string().nullish(),
    })
    .nullish(),
});

type ClaudeUsageResponse = z.infer<typeof ClaudeUsageResponseSchema>;
type ClaudeLimit = z.infer<typeof ClaudeLimitSchema>;

const SCOPED_WEEKLY_KIND = "weekly_scoped";

/**
 * A weekly limit scoped to one model or one surface, normalized away from whichever
 * shape of the response described it.
 *
 * The API describes the same limit two ways during the migration: a legacy top-level
 * `seven_day_<model>` key, and an entry in `limits[]`. Everything downstream works on
 * this one representation so the two shapes are reconciled exactly once, in
 * `reconcileScopedLimits`, rather than at each place a window is built.
 */
interface ScopedLimit {
  dimension: "model" | "surface";
  /** The API's own identifier. Null on every response observed so far. */
  id: string | null;
  /** Display name, or the id when the API sends no display name. */
  name: string;
  usedPct: number | null;
  resetsAt: string | null;
}

// Windows that describe no particular model or surface.
const UNSCOPED_WINDOWS: ReadonlyArray<{
  field: "five_hour" | "seven_day";
  id: string;
  label: string;
  shortLabel: string;
  summary: boolean;
}> = [
  { field: "five_hour", id: "five_hour", label: "Session", shortLabel: "5h", summary: true },
  { field: "seven_day", id: "weekly", label: "Weekly", shortLabel: "wk", summary: true },
];

// Scoped windows from before `limits[]` existed. Declaring the dimension here is what
// stops a *surface* named "Omelette" from being mistaken for the legacy Omelette *model*
// window: these keys are model-scoped by definition.
const LEGACY_SCOPED_WINDOWS: ReadonlyArray<{
  field: "seven_day_opus" | "seven_day_omelette";
  name: string;
}> = [
  { field: "seven_day_opus", name: "Opus" },
  { field: "seven_day_omelette", name: "Omelette" },
];

/** Fold a name down to the characters an id is allowed to carry. */
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Whether two descriptions denote the same limit. This is the single definition of
 * identity for scoped limits; nothing else may compare them, and in particular nothing
 * may compare display labels, which are presentation rather than identity.
 *
 * - Different dimensions are never the same limit, so a surface and a model sharing a
 *   name stay apart.
 * - When both sides carry the API's own id, that id decides, so `fable-pro` and
 *   `fable_pro` stay apart.
 * - Otherwise fall back to the normalized name, which is the only link available between
 *   a legacy key (never has an id) and its `limits[]` counterpart.
 */
function isSameLimit(a: ScopedLimit, b: ScopedLimit): boolean {
  if (a.dimension !== b.dimension) return false;
  if (a.id && b.id) return a.id === b.id;
  return normalizeName(a.name) === normalizeName(b.name);
}

/**
 * Merge the legacy and `limits[]` descriptions into one limit per identity.
 *
 * A `limits[]` entry wins on identity because that is the representation the API is
 * migrating towards, so a limit keeps the same window id whichever shape carried it.
 * Its values are nullable though, so each field falls back to the legacy twin instead of
 * discarding a number the response did contain.
 */
function reconcileScopedLimits(
  legacy: ScopedLimit[],
  fromLimitsArray: ScopedLimit[],
): ScopedLimit[] {
  const reconciled = [...legacy];
  for (const limit of fromLimitsArray) {
    const index = reconciled.findIndex((candidate) => isSameLimit(candidate, limit));
    if (index === -1) {
      reconciled.push(limit);
      continue;
    }
    const twin = reconciled[index];
    reconciled[index] = {
      ...limit,
      usedPct: limit.usedPct ?? twin?.usedPct ?? null,
      resetsAt: limit.resetsAt ?? twin?.resetsAt ?? null,
    };
  }
  return reconciled;
}

function scopedLimitFromLegacy(
  spec: (typeof LEGACY_SCOPED_WINDOWS)[number],
  window: z.infer<typeof ClaudeUsageWindowSchema>,
): ScopedLimit {
  return {
    dimension: "model",
    id: null,
    name: spec.name,
    usedPct: window.utilization,
    resetsAt: window.resets_at ?? null,
  };
}

/** The scope of a `limits[]` entry, or null when it names nothing renderable. */
function scopedLimitFromEntry(limit: ClaudeLimit): ScopedLimit | null {
  for (const dimension of ["model", "surface"] as const) {
    const entry = limit.scope?.[dimension];
    const id = entry?.id?.trim() || null;
    const name = entry?.display_name?.trim() || id;
    if (name) {
      return {
        dimension,
        id,
        name,
        usedPct: limit.percent ?? null,
        resetsAt: limit.resets_at ?? null,
      };
    }
  }
  return null;
}

// The client uses window ids as React keys, so they must be stable across refreshes and
// unique within a response. An API-supplied id is already an identifier and is used
// verbatim (ids elsewhere carry punctuation too, e.g. MiniMax's `interval_MiniMax-M2.7`);
// only a name fallback is normalized. Normalizing an id would collapse `fable-pro` and
// `fable_pro` into one window.
function scopedWindowId(limit: ScopedLimit): string {
  return `weekly_${limit.dimension}_${limit.id ?? normalizeName(limit.name)}`;
}

// Backstop for the one residual case identity cannot rule out: an entry whose verbatim id
// equals another entry's normalized name. Suffix rather than drop, because a missing bar
// is the bug this change exists to fix.
function uniqueWindowId(candidate: string, taken: Set<string>): string {
  if (!taken.has(candidate)) return candidate;
  for (let suffix = 2; ; suffix += 1) {
    const next = `${candidate}_${suffix}`;
    if (!taken.has(next)) return next;
  }
}

function legacyScopedLimits(resp: ClaudeUsageResponse): ScopedLimit[] {
  const limits: ScopedLimit[] = [];
  for (const spec of LEGACY_SCOPED_WINDOWS) {
    const window = resp[spec.field];
    if (window) limits.push(scopedLimitFromLegacy(spec, window));
  }
  return limits;
}

function unscopedWindows(resp: ClaudeUsageResponse): UsageWindow[] {
  const windows: UsageWindow[] = [];
  for (const spec of UNSCOPED_WINDOWS) {
    const window = resp[spec.field];
    if (!window) continue;
    windows.push(
      windowFromUsedPct({
        id: spec.id,
        label: spec.label,
        shortLabel: spec.shortLabel,
        summary: spec.summary,
        utilizationPct: window.utilization,
        durationSeconds: spec.field === "five_hour" ? 5 * 3600 : 7 * 86400,
        resetsAt: window.resets_at ?? null,
        tone: toneFromUsedPct(window.utilization),
      }),
    );
  }
  return windows;
}

function scopedWindows(limits: ScopedLimit[]): UsageWindow[] {
  const taken = new Set<string>();
  return limits.map((limit) => {
    const id = uniqueWindowId(scopedWindowId(limit), taken);
    taken.add(id);
    // Emitted even at 0% and inactive: a zero bar answers "how much of this model have I
    // used", and the bar must not come and go between refreshes.
    return windowFromUsedPct({
      id,
      label: `Weekly \u00b7 ${limit.name}`,
      shortLabel: `wk ${limit.name}`,
      utilizationPct: limit.usedPct,
      durationSeconds: 7 * 86400,
      resetsAt: limit.resetsAt,
      tone: toneFromUsedPct(limit.usedPct),
    });
  });
}

export interface ClaudeLookup {
  home?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * The Claude Code login of this scope. Reads only Claude Code's config file, so it costs nothing
 * and serves live observation routing as well as listing.
 */
export async function discover(
  scope: UsageScope,
  lookup: ClaudeLookup = {},
): Promise<UsageAccount[]> {
  if (scope.kind === "session" && scope.provider !== "claude") return [];
  const env = {
    ...(scope.kind === "session" ? scope.env : (lookup.env ?? process.env)),
    ...scope.launch?.env,
  };
  if (shouldSuppressLocalClaudeAuth(env, scope.launch)) return [];
  const login: ClaudeLogin = {
    command: scope.launch?.command.trim() || "claude",
    home: env.HOME || env.USERPROFILE || lookup.home || homedir(),
    ...(env.CLAUDE_CONFIG_DIR ? { configDir: env.CLAUDE_CONFIG_DIR } : {}),
    ...(env.CLAUDE_SECURESTORAGE_CONFIG_DIR !== undefined
      ? { secureStorageDir: env.CLAUDE_SECURESTORAGE_CONFIG_DIR }
      : {}),
  };
  const account = await readClaudeAccount(login);
  if (!account) return [];
  return [
    {
      ...account,
      harness: "Claude",
      provider: "claude",
      input: { ...login, accountKey: account.key },
    },
  ];
}

function hasNonEmpty(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

export const CLAUDE_ISOLATING_FLAGS = ["--settings", "--setting-sources", "--bare"] as const;

/**
 * Suppresses the local Claude Code login when the provider or session
 * authenticates through explicit env tokens, a non-Anthropic endpoint, or a wrapper/isolated launch.
 * Custom `CLAUDE_CONFIG_DIR` profiles and harmless flags (e.g. `--chrome`) on the stock CLI binary
 * are unaffected.
 */
function shouldSuppressLocalClaudeAuth(
  env: NodeJS.ProcessEnv,
  launch: UsageScope["launch"] | undefined,
): boolean {
  if (
    isWrapperLaunch({
      launch,
      expectedBinary: "claude",
      isolatingFlags: CLAUDE_ISOLATING_FLAGS,
    })
  )
    return true;
  if (
    hasNonEmpty(env.CLAUDE_CODE_OAUTH_TOKEN) ||
    hasNonEmpty(env.ANTHROPIC_API_KEY) ||
    hasNonEmpty(env.ANTHROPIC_AUTH_TOKEN)
  ) {
    return true;
  }
  const baseUrl = env.ANTHROPIC_BASE_URL?.trim();
  const foreign =
    Boolean(baseUrl) && baseUrl!.replace(/\/+$/, "").toLowerCase() !== "https://api.anthropic.com";
  return (
    enabled(env.CLAUDE_CODE_USE_BEDROCK) ||
    enabled(env.CLAUDE_CODE_USE_VERTEX) ||
    enabled(env.CLAUDE_CODE_USE_FOUNDRY) ||
    foreign
  );
}

function enabled(value: string | undefined): boolean {
  return value === "1" || value?.toLowerCase() === "true" || value?.toLowerCase() === "yes";
}

function extraUsageSummaryWindow(
  extraUsage: ClaudeUsageResponse["extra_usage"],
): UsageWindow | null {
  if (!extraUsage || extraUsage.is_enabled === false) return null;
  const usedPct = usedPctOf(extraUsage.used_credits, extraUsage.monthly_limit);
  if (usedPct === null) return null;
  return windowFromUsedPct({
    id: "extra_usage_monthly",
    label: "Monthly spend",
    shortLabel: "mo",
    summary: true,
    utilizationPct: usedPct,
    resetsAt: null,
    tone: toneFromUsedPct(usedPct),
  });
}

function extraUsageBalances(extraUsage: ClaudeUsageResponse["extra_usage"]) {
  if (extraUsage?.currency?.toUpperCase() !== "USD") return [];
  const used = extraUsage.used_credits == null ? undefined : extraUsage.used_credits / 100;
  const limit = extraUsage.monthly_limit == null ? undefined : extraUsage.monthly_limit / 100;
  if (used == null && limit == null) return [];
  return [
    {
      id: "extra_usage_monthly",
      label: "Extra usage",
      shortLabel: "extra",
      used,
      remaining: used != null && limit != null ? Math.max(0, limit - used) : undefined,
      limit,
      unit: "usd" as const,
      tone: toneFromUsedPct(
        used != null && limit != null && limit > 0 ? (used / limit) * 100 : null,
      ),
    },
  ];
}

/**
 * Scoped limits carried by `limits[]`.
 *
 * Entries are validated one at a time so a single malformed or newly-shaped entry
 * cannot fail the whole response and take the windows that already parsed with it.
 */
function scopedLimitsFromResponse(limits: ClaudeUsageResponse["limits"]): ScopedLimit[] {
  if (!limits) return [];

  const parsed: ScopedLimit[] = [];
  for (const entry of limits) {
    const result = ClaudeLimitSchema.safeParse(entry);
    if (!result.success) {
      console.warn({ err: result.error }, "Skipping unparseable Claude usage limit entry");
      continue;
    }
    if (result.data.kind !== SCOPED_WEEKLY_KIND) continue;

    const limit = scopedLimitFromEntry(result.data);
    if (!limit) {
      console.warn("Skipping scoped Claude usage limit with no resolvable scope name");
      continue;
    }
    parsed.push(limit);
  }
  return parsed;
}

function usageWindows(resp: ClaudeUsageResponse): UsageWindow[] {
  const scoped = reconcileScopedLimits(
    legacyScopedLimits(resp),
    scopedLimitsFromResponse(resp.limits),
  );
  const windows = [...unscopedWindows(resp), ...scopedWindows(scoped)];
  if (windows.length > 0) return windows;
  const summaryWindow = extraUsageSummaryWindow(resp.extra_usage);
  return summaryWindow ? [summaryWindow] : [];
}

function extraUsageDetails(extraUsage: ClaudeUsageResponse["extra_usage"]): UsageDetail[] {
  if (extraUsage?.is_enabled === undefined) return [];
  return [
    {
      id: "extra_usage",
      label: "Extra usage",
      value: extraUsage.is_enabled ? "Enabled" : "Disabled",
    },
  ];
}
function planLabel(subscription: string | undefined): string | undefined {
  return subscription?.replace(/^Claude\s+/i, "").trim() || undefined;
}

export async function fetchUsage(
  { accountKey, ...login }: UsageInput,
  read: ReadPlanUsage = readPlanUsage,
  now: () => number = Date.now,
): Promise<UsageReport> {
  const account = await readClaudeAccount(login);
  if (!account) throw new Error("Claude Code is no longer signed in");
  if (account.key !== accountKey)
    throw new Error(
      "This Claude login now belongs to a different account. Refresh the usage list.",
    );

  let resp: ClaudeUsageResponse;
  let plan: string | undefined;
  try {
    const usage = await read(login);
    if (!usage.available)
      return unavailable({ kind: "no_quota", detail: "Plan limits do not apply to this login." });
    if (usage.rateLimits == null) throw new Error("Claude Code could not read the plan's usage.");
    resp = ClaudeUsageResponseSchema.parse(usage.rateLimits);
    plan = planLabel(usage.subscription);
  } catch (error) {
    console.warn({ err: error }, "Reading usage from Claude Code failed");
    return {
      status: "error",
      error:
        error instanceof z.ZodError
          ? "Claude Code reported usage in an unknown format."
          : errorMessage(error),
      retryAt: new Date(now() + FAILED_READ_RETRY_MS).toISOString(),
    };
  }

  const windows = usageWindows(resp);
  const balances = extraUsageBalances(resp.extra_usage);

  if (windows.length === 0 && balances.length === 0) {
    // The response parsed but described nothing. That silence is how the previous
    // shape change went unnoticed, so make it greppable. `warn` and not `debug`
    // because file logging defaults to `info`.
    console.warn("Claude usage response parsed but produced no windows");
  }

  return {
    status: "available",
    planLabel: plan,
    windows,
    balances,
    details: extraUsageDetails(resp.extra_usage),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
