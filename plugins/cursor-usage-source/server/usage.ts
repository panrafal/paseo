import type { UsageInput } from "../shared/input.js";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  balanceToneFromRemaining,
  toneFromUsedPct,
  usedPctOf,
  unavailable,
  type UsageAccount,
  windowFromUsedPct,
  type UsageBalance,
  type UsageDetail,
  type UsageReport,
  type UsageScope,
  type UsageWindow,
} from "@getpaseo/plugin/server/usage";

const ApiNumberSchema = z.coerce.number().finite();
const ApiNullableNumberSchema = z.preprocess(
  (value) => (value == null ? null : value),
  ApiNumberSchema.nullable(),
);
function toIsoStringOrNull(timestampMs: number): string | null {
  const date = new Date(timestampMs);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

// Cursor desktop stores auth in VS Code's ItemTable (state.vscdb). Modern builds store
// `cursorAuth/accessToken` as either a plain JWT or `cursor-safe-storage:v1:` Electron
// safeStorage ciphertext (Cursor 3.27+ with `cursor.storage.authTokenEncryptionAtRest`).
// Older builds kept a JSON blob under `cursorAuthStatus`. Read it with node:sqlite so we
// don't depend on a `sqlite3` CLI, which isn't installed by default on Windows or many
// Linux hosts. `cursor-agent` keeps its own login in the macOS Keychain by default, or in
// a platform-specific `auth.json` file.
const CURSOR_ACCESS_TOKEN_KEY = "cursorAuth/accessToken";
const CURSOR_LEGACY_AUTH_KEY = "cursorAuthStatus";

// Only Cursor itself can decrypt Electron safeStorage values (its Keychain key is
// app-private and reading it would prompt the user), so encrypted values are skipped.
const ENCRYPTED_CURSOR_TOKEN_PREFIX = "cursor-safe-storage:";

// On macOS, cursor-agent stores its login in the Keychain by default (service
// `cursor-access-token`, account `cursor-user`) unless AGENT_CLI_CREDENTIAL_STORE=file.
const CURSOR_KEYCHAIN_SERVICE = "cursor-access-token";
const CURSOR_KEYCHAIN_ACCOUNT = "cursor-user";
const CURSOR_KEYCHAIN_TIMEOUT_MS = 2_000;

const execFileAsync = promisify(execFile);

/** Runs `security` with the given arguments; resolves to trimmed stdout, or null on failure. */
export type SecurityCommandRunner = (args: string[]) => Promise<string | null>;
export type CursorKeychainReader = (service: string) => Promise<string | null>;

export interface CursorCredentialLookup {
  platform?: NodeJS.Platform;
  home?: string;
  env?: NodeJS.ProcessEnv;
  readKeychain?: CursorKeychainReader;
}

async function runSecurityCommand(args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("security", args, {
      timeout: CURSOR_KEYCHAIN_TIMEOUT_MS,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

export function readCursorAgentKeychainToken(
  service: string = CURSOR_KEYCHAIN_SERVICE,
  run: SecurityCommandRunner = runSecurityCommand,
): Promise<string | null> {
  return run(["find-generic-password", "-s", service, "-a", CURSOR_KEYCHAIN_ACCOUNT, "-w"]);
}

function usableCursorToken(value: string | null | undefined): string | null {
  const token = value?.trim();
  if (!token || token.startsWith(ENCRYPTED_CURSOR_TOKEN_PREFIX)) return null;
  return token;
}

// @types/node@20 predates the node:sqlite typings; declare the slice we use.
interface CursorStateStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined;
}
interface CursorStateDatabase {
  prepare(sql: string): CursorStateStatement;
  close(): void;
}
interface NodeSqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => CursorStateDatabase;
}

const CursorBillingCycleTimestampSchema = z.preprocess(
  (value) => (typeof value === "string" || typeof value === "number" ? value : null),
  z.union([z.string(), z.number()]).nullable(),
);

const SINGLE_POOL_PLAN_NAMES = new Set(["start", "express"]);

// Request-based included usage is 500 requests per seat, at $0.04 each.
const INCLUDED_REQUESTS_PER_SEAT = 500;
const CENTS_PER_INCLUDED_REQUEST = 4;
const FREE_OWNER_ROLES = new Set(["FREE_OWNER", "TEAM_ROLE_FREE_OWNER"]);

const CursorPlanUsageSchema = z.object({
  totalSpend: ApiNullableNumberSchema,
  includedSpend: ApiNullableNumberSchema,
  bonusSpend: ApiNullableNumberSchema,
  remaining: ApiNullableNumberSchema,
  limit: ApiNullableNumberSchema,
  autoPercentUsed: ApiNullableNumberSchema,
  apiPercentUsed: ApiNullableNumberSchema,
  totalPercentUsed: ApiNullableNumberSchema,
});

const CursorSpendLimitUsageSchema = z.object({
  totalSpend: ApiNullableNumberSchema,
  pooledLimit: ApiNullableNumberSchema,
  pooledUsed: ApiNullableNumberSchema,
  pooledRemaining: ApiNullableNumberSchema,
  individualLimit: ApiNullableNumberSchema,
  individualUsed: ApiNullableNumberSchema,
  individualRemaining: ApiNullableNumberSchema,
  limitType: z.string().nullish(),
});

const CursorUsageResponseSchema = z.object({
  planUsage: CursorPlanUsageSchema.nullish(),
  spendLimitUsage: CursorSpendLimitUsageSchema.nullish(),
  billingCycleStart: CursorBillingCycleTimestampSchema,
  billingCycleEnd: CursorBillingCycleTimestampSchema,
  autoModelSelectedDisplayMessage: z.string().nullish(),
  namedModelSelectedDisplayMessage: z.string().nullish(),
});

const CursorPlanInfoResponseSchema = z.object({
  planInfo: z
    .object({
      planName: z.string().optional(),
    })
    .nullish(),
});

const CursorHardLimitResponseSchema = z.object({
  noUsageBasedAllowed: z.boolean().optional(),
  hardLimit: z.union([z.number(), z.string()]).optional(),
});

const CursorTeamSchema = z.object({
  id: ApiNullableNumberSchema,
  name: z.string().optional(),
  role: z.string().optional(),
  requestQuotaPerSeat: ApiNullableNumberSchema,
  selfServeTieredPricingEnabled: z.boolean().optional(),
  pricingStrategy: z.string().optional(),
});

const CursorTeamsResponseSchema = z.object({
  teams: z.array(CursorTeamSchema).nullish(),
});

const CursorAuthStatusSchema = z.object({
  accessToken: z.string().optional(),
});

type CursorUsageResponse = z.infer<typeof CursorUsageResponseSchema>;
type CursorHardLimitResponse = z.infer<typeof CursorHardLimitResponseSchema>;
type CursorTeam = z.infer<typeof CursorTeamSchema>;
type CursorTeamWithId = CursorTeam & { id: number };
type CursorSpendLimitUsage = NonNullable<CursorUsageResponse["spendLimitUsage"]>;

// Spending page `rz.UNLIMITED_CAP`: a hardLimit at or above this is "Unlimited".
const CURSOR_UNLIMITED_HARD_LIMIT = 100_000_000;
const ON_DEMAND_LABEL = "On-Demand Spending";

function parseCursorBillingCycleTimestamp(
  value: CursorUsageResponse["billingCycleStart"],
): string | null {
  if (value === null) return null;

  const raw = String(value).trim();
  if (!raw) return null;

  const numeric = Number(raw);
  if (Number.isFinite(numeric)) {
    const timestampMs = Math.abs(numeric) < 10_000_000_000 ? numeric * 1000 : numeric;
    return toIsoStringOrNull(timestampMs);
  }

  return toIsoStringOrNull(new Date(raw).getTime());
}

function centsToDollars(value: number | null): number | null {
  return value === null ? null : value / 100;
}

function parsePercentFromMessage(message: string | null | undefined): number | null {
  if (!message) return null;
  const match = message.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!match?.[1]) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

function isSinglePoolPlan(planName: string | null): boolean {
  const name = planName?.trim().toLowerCase();
  return name != null && SINGLE_POOL_PLAN_NAMES.has(name);
}

function isFreeOwnerRole(role: string | undefined): boolean {
  return role != null && FREE_OWNER_ROLES.has(role);
}

function isCurrentTokenTeam(team: CursorTeam | null): boolean {
  return team != null && team.selfServeTieredPricingEnabled === true && !isFreeOwnerRole(team.role);
}

// Token-priced teams without the current per-seat pools use a dollar included
// meter. Everything else on a team is the older request-based included quota.
function isRequestBasedTeam(team: CursorTeam | null): boolean {
  if (team == null || isCurrentTokenTeam(team)) return false;
  return team.pricingStrategy !== "tokens";
}

function usableTeam(team: CursorTeam | null): CursorTeamWithId | null {
  if (team == null || team.id == null) return null;
  return { ...team, id: team.id };
}

function requestCountFromSpendCents(cents: number): number {
  return Math.ceil(cents / CENTS_PER_INCLUDED_REQUEST);
}

function percentWindow(input: {
  id: string;
  label: string;
  utilizationPct: number;
  resetsAt: string | null;
}): UsageWindow {
  return windowFromUsedPct({
    id: input.id,
    label: input.label,
    utilizationPct: input.utilizationPct,
    resetsAt: input.resetsAt,
    tone: toneFromUsedPct(input.utilizationPct),
  });
}

function monthlyUsageWindow(utilizationPct: number, resetsAt: string | null): UsageWindow {
  return percentWindow({
    id: "monthly_usage",
    label: "Monthly usage",
    utilizationPct,
    resetsAt,
  });
}

function poolPercent(input: {
  value: number | null;
  message: string | null | undefined;
  numeric: boolean;
  fillMissingZeros: boolean;
}): number | null {
  if (input.fillMissingZeros) return input.value ?? 0;
  if (input.numeric) return input.value;
  return parsePercentFromMessage(input.message);
}

function modelPoolWindows(input: {
  resp: CursorUsageResponse;
  planName: string | null;
  resetsAt: string | null;
  fillMissingZeros?: boolean;
}): UsageWindow[] {
  const { resp, planName, resetsAt, fillMissingZeros = false } = input;
  const planUsage = resp.planUsage;
  const totalPct = planUsage?.totalPercentUsed ?? null;

  if (isSinglePoolPlan(planName) && totalPct != null) {
    return [monthlyUsageWindow(totalPct, resetsAt)];
  }

  const numeric =
    fillMissingZeros || planUsage?.autoPercentUsed != null || planUsage?.apiPercentUsed != null;
  const windows: UsageWindow[] = [];
  for (const pool of [
    {
      id: "cursor_models",
      label: "Cursor Models",
      value: planUsage?.autoPercentUsed ?? null,
      message: resp.autoModelSelectedDisplayMessage,
    },
    {
      id: "other_models",
      label: "Other Models",
      value: planUsage?.apiPercentUsed ?? null,
      message: resp.namedModelSelectedDisplayMessage,
    },
  ]) {
    const pct = poolPercent({
      value: pool.value,
      message: pool.message,
      numeric,
      fillMissingZeros,
    });
    if (pct == null) continue;
    windows.push(
      percentWindow({
        id: pool.id,
        label: pool.label,
        utilizationPct: pct,
        resetsAt,
      }),
    );
  }
  if (windows.length > 0) return windows;
  if (totalPct != null) return [monthlyUsageWindow(totalPct, resetsAt)];
  return [];
}

function usdBalance(input: {
  id: string;
  label: string;
  shortLabel?: string;
  usedCents: number | null;
  remainingCents: number | null;
  limitCents: number | null;
  resetsAt: string | null;
}): UsageBalance | null {
  const used = centsToDollars(input.usedCents);
  const remaining = centsToDollars(input.remainingCents);
  const limit = centsToDollars(input.limitCents);
  if (used == null && remaining == null && limit == null) return null;

  const usedPct = usedPctOf(used, limit);
  return {
    id: input.id,
    label: input.label,
    shortLabel: input.shortLabel,
    used,
    remaining,
    limit,
    unit: "usd",
    resetsAt: input.resetsAt,
    tone: usedPct != null ? toneFromUsedPct(usedPct) : balanceToneFromRemaining(remaining),
  };
}

function appendUsdBalance(balances: UsageBalance[], input: Parameters<typeof usdBalance>[0]): void {
  const balance = usdBalance(input);
  if (balance) balances.push(balance);
}

function dollarBalances(input: {
  resp: CursorUsageResponse;
  resetsAt: string | null;
}): UsageBalance[] {
  const { resp, resetsAt } = input;
  const balances: UsageBalance[] = [];
  if (resp.planUsage) {
    appendUsdBalance(balances, {
      id: "included_usage",
      label: "Your included usage",
      // The dollar amounts already say what the balance is.
      shortLabel: "",
      usedCents: resp.planUsage.totalSpend,
      remainingCents: resp.planUsage.remaining,
      limitCents: resp.planUsage.limit,
      resetsAt,
    });
  } else if (resp.spendLimitUsage?.individualUsed != null) {
    appendUsdBalance(balances, {
      id: "monthly_usage_usd",
      label: "Your monthly usage",
      usedCents: resp.spendLimitUsage.individualUsed,
      remainingCents: resp.spendLimitUsage.individualRemaining ?? null,
      limitCents: resp.spendLimitUsage.individualLimit ?? null,
      resetsAt,
    });
  }

  return balances;
}

function includedRequestBalance(input: {
  team: CursorTeam;
  resp: CursorUsageResponse;
  resetsAt: string | null;
}): UsageBalance | null {
  const quota = input.team.requestQuotaPerSeat;
  const limit = quota != null && quota > 0 ? INCLUDED_REQUESTS_PER_SEAT * quota : null;
  const planUsedCents =
    input.resp.planUsage?.includedSpend ?? input.resp.planUsage?.totalSpend ?? null;
  const used =
    planUsedCents != null && planUsedCents > 0 ? requestCountFromSpendCents(planUsedCents) : 0;
  if (limit == null && (planUsedCents == null || planUsedCents <= 0)) return null;

  const capped = limit != null ? Math.min(used, limit) : used;
  const remaining = limit != null ? Math.max(0, limit - capped) : null;
  const usedPct = usedPctOf(capped, limit);
  return {
    id: "included_requests",
    label: "Included-Request Usage",
    used: capped,
    remaining,
    limit,
    unit: "requests",
    resetsAt: input.resetsAt,
    tone: usedPct != null ? toneFromUsedPct(usedPct) : balanceToneFromRemaining(remaining),
  };
}

function includedBalances(input: {
  team: CursorTeamWithId | null;
  resp: CursorUsageResponse;
  windows: UsageWindow[];
  billingCycleEnd: string | null;
}): UsageBalance[] {
  if (input.windows.length > 0) return [];
  if (input.team && isRequestBasedTeam(input.team)) {
    const request = includedRequestBalance({
      team: input.team,
      resp: input.resp,
      resetsAt: input.billingCycleEnd,
    });
    return request ? [request] : [];
  }
  return dollarBalances({ resp: input.resp, resetsAt: input.billingCycleEnd });
}

function numericHardLimitDollars(hardLimit: CursorHardLimitResponse["hardLimit"]): number | null {
  if (typeof hardLimit === "number" && Number.isFinite(hardLimit)) return hardLimit;
  if (typeof hardLimit === "string") {
    const value = Number(hardLimit);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

function isOnDemandDisabled(hardLimit: CursorHardLimitResponse | null): boolean {
  return hardLimit?.noUsageBasedAllowed === true || hardLimit?.hardLimit === "no-usage-based";
}

function onDemandLimitCents(
  limitDollars: number | null,
  spend: CursorSpendLimitUsage | null | undefined,
): number | null {
  if (limitDollars != null && limitDollars >= CURSOR_UNLIMITED_HARD_LIMIT) return null;
  if (limitDollars != null && limitDollars > 0) return limitDollars * 100;
  const spendLimitCents = spend?.individualLimit;
  return spendLimitCents != null && spendLimitCents > 0 ? spendLimitCents : null;
}

// cursor.com/dashboard/spending On-Demand cell (`DK`):
// noUsageBasedAllowed / hardLimit === "no-usage-based" → "Disabled"
// unlimited → "$used"; fixed → "$used / $limit" (used is cents, limit is dollars).
function onDemandUsage(input: {
  hardLimit: CursorHardLimitResponse | null;
  spend: CursorSpendLimitUsage | null | undefined;
  resetsAt: string | null;
}): { balances: UsageBalance[]; details: UsageDetail[] } {
  const { hardLimit, spend, resetsAt } = input;
  if (isOnDemandDisabled(hardLimit)) {
    return {
      balances: [],
      details: [{ id: "on_demand", label: ON_DEMAND_LABEL, value: "Disabled" }],
    };
  }

  const limitDollars = numericHardLimitDollars(hardLimit?.hardLimit);
  const unlimited = limitDollars != null && limitDollars >= CURSOR_UNLIMITED_HARD_LIMIT;
  const limitCents = onDemandLimitCents(limitDollars, spend);
  const enabled =
    limitCents != null ||
    unlimited ||
    spend?.individualUsed != null ||
    hardLimit?.noUsageBasedAllowed === false;
  if (!enabled) return { balances: [], details: [] };

  const balances: UsageBalance[] = [];
  appendUsdBalance(balances, {
    id: "on_demand",
    label: ON_DEMAND_LABEL,
    usedCents: spend?.individualUsed ?? 0,
    remainingCents: limitCents == null ? null : (spend?.individualRemaining ?? null),
    limitCents,
    resetsAt,
  });
  return { balances, details: [] };
}

function readItemTableValue(db: CursorStateDatabase, key: string): string | null {
  const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get(key);
  const value = row?.["value"];
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("utf8");
  return null;
}

function cursorTokenFromDb(db: CursorStateDatabase): string | null {
  const modern = usableCursorToken(readItemTableValue(db, CURSOR_ACCESS_TOKEN_KEY));
  if (modern) return modern;

  const legacy = readItemTableValue(db, CURSOR_LEGACY_AUTH_KEY);
  if (legacy) {
    try {
      const parsed = CursorAuthStatusSchema.parse(JSON.parse(legacy));
      return usableCursorToken(parsed.accessToken);
    } catch {
      // ignore a malformed legacy blob
    }
  }
  return null;
}

async function readCursorTokenFromSqlite(path: string): Promise<string | null> {
  // Held in a variable so TypeScript skips module resolution: @types/node@20 has no
  // node:sqlite typings yet, while the runtime (Node 22+ / Electron) provides it.
  const sqliteSpecifier: string = "node:sqlite";
  let sqlite: NodeSqliteModule;
  try {
    sqlite = (await import(sqliteSpecifier)) as unknown as NodeSqliteModule;
  } catch {
    return null; // runtime without node:sqlite
  }

  if (!existsSync(path)) return null;
  let db: CursorStateDatabase | undefined;
  try {
    db = new sqlite.DatabaseSync(path, { readOnly: true });
    return cursorTokenFromDb(db);
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function readCursorTokenFromAuthJson(path: string): Promise<string | null> {
  if (!existsSync(path)) return null;
  try {
    const parsed = CursorAuthStatusSchema.parse(JSON.parse(await readFile(path, "utf8")));
    return usableCursorToken(parsed.accessToken);
  } catch {
    return null;
  }
}

export async function fetchUsage(
  input: UsageInput,
  fetchApi: typeof fetch = fetch,
  lookup: CursorCredentialLookup = {},
): Promise<UsageReport> {
  const token = await readToken(input, lookup);
  if (!token) throw new Error("Cursor login store no longer exists");

  async function cursorDashboardRequest(
    method: string,
    body: Record<string, unknown> = {},
  ): Promise<Response> {
    return fetchApi(`https://api2.cursor.sh/aiserver.v1.DashboardService/${method}`, {
      signal: AbortSignal.timeout(15_000),
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Connect-Protocol-Version": "1",
      },
      body: JSON.stringify(body),
    });
  }

  async function fetchOptionalDashboard<T>(
    method: string,
    schema: z.ZodType<T>,
  ): Promise<T | null> {
    try {
      const res = await cursorDashboardRequest(method);
      if (!res.ok) return null;
      const parsed = schema.safeParse(await res.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  const teams = await fetchOptionalDashboard("GetTeams", CursorTeamsResponseSchema);
  const team = usableTeam(teams?.teams?.[0] ?? null);

  const usageResponse = await cursorDashboardRequest(
    "GetCurrentPeriodUsage",
    team?.id == null ? {} : { teamId: team.id },
  );
  if (usageResponse.status === 401 || usageResponse.status === 403) {
    return unavailable({ kind: "rejected", status: usageResponse.status });
  }
  if (!usageResponse.ok) throw new Error(`Cursor usage API returned ${usageResponse.status}`);

  const resp = CursorUsageResponseSchema.parse(await usageResponse.json());
  const [planInfo, hardLimit] = await Promise.all([
    fetchOptionalDashboard("GetPlanInfo", CursorPlanInfoResponseSchema),
    fetchOptionalDashboard("GetHardLimit", CursorHardLimitResponseSchema),
  ]);

  const planName = planInfo?.planInfo?.planName?.trim() || null;
  const billingCycleEnd = parseCursorBillingCycleTimestamp(resp.billingCycleEnd);
  const windows = modelPoolWindows({
    resp,
    planName,
    resetsAt: billingCycleEnd,
    fillMissingZeros: isCurrentTokenTeam(team),
  });
  // Start/Express hides the On-Demand section (`!b && !B` in `DK`).
  const onDemand = isSinglePoolPlan(planName)
    ? { balances: [], details: [] }
    : onDemandUsage({
        hardLimit,
        spend: resp.spendLimitUsage,
        resetsAt: billingCycleEnd,
      });

  return {
    status: "available",
    planLabel: planName ?? undefined,
    windows,
    balances: [...includedBalances({ team, resp, windows, billingCycleEnd }), ...onDemand.balances],
    details: onDemand.details,
  };
}

async function readToken(
  input: UsageInput,
  lookup: CursorCredentialLookup = {},
): Promise<string | undefined> {
  const env = lookup.env ?? process.env;
  switch (input.store) {
    case "env":
      return usableCursorToken(env[input.locator]) ?? undefined;
    case "sqlite":
      return (await readCursorTokenFromSqlite(input.locator)) ?? undefined;
    case "file":
      return (await readCursorTokenFromAuthJson(input.locator)) ?? undefined;
    case "keychain": {
      if (!lookup.readKeychain && (lookup.platform ?? process.platform) !== "darwin") {
        return undefined;
      }
      const readKeychain = lookup.readKeychain ?? readCursorAgentKeychainToken;
      return usableCursorToken(await readKeychain(input.locator)) ?? undefined;
    }
  }
}

const CursorIdentitySchema = z.object({ sub: z.string().min(1) });

function cursorAccount(token: string, input: UsageInput): UsageAccount {
  const parts = token.split(".");
  if (parts.length === 3) {
    try {
      const payload: unknown = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
      const identity = CursorIdentitySchema.safeParse(payload);
      if (identity.success) {
        const key = createHash("sha256").update(identity.data.sub).digest("hex");
        return { key: `account-${key}`, input };
      }
    } catch {
      // Non-JWT logins still have a usage card, isolated to their credential store.
    }
  }
  const key = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  return { key: `store-${key}`, input };
}

function globalCandidates(lookup: CursorCredentialLookup): UsageInput[] {
  const platform = lookup.platform ?? process.platform;
  const env = lookup.env ?? process.env;
  const home = lookup.home ?? homedir();
  const appData =
    env.APPDATA || (platform === "win32" ? join(home, "AppData", "Roaming") : undefined);

  const candidates: UsageInput[] = [];
  const seenLocators = new Set<string>();
  const add = (input: UsageInput) => {
    const id = `${input.store}:${input.locator}`;
    if (seenLocators.has(id)) return;
    seenLocators.add(id);
    candidates.push(input);
  };

  for (const locator of ["CURSOR_ACCESS_TOKEN", "CURSOR_TOKEN"]) {
    add({ store: "env", locator });
  }

  if (appData) {
    add({
      store: "sqlite",
      locator: join(appData, "Cursor", "User", "globalStorage", "state.vscdb"),
    });
  }
  add({
    store: "sqlite",
    locator: join(
      home,
      "Library",
      "Application Support",
      "Cursor",
      "User",
      "globalStorage",
      "state.vscdb",
    ),
  });
  if (env.XDG_CONFIG_HOME) {
    add({
      store: "sqlite",
      locator: join(env.XDG_CONFIG_HOME, "Cursor", "User", "globalStorage", "state.vscdb"),
    });
  }
  add({
    store: "sqlite",
    locator: join(home, ".config", "Cursor", "User", "globalStorage", "state.vscdb"),
  });

  if (appData) {
    add({ store: "file", locator: join(appData, "Cursor", "auth.json") });
  }
  if (env.XDG_CONFIG_HOME) {
    add({ store: "file", locator: join(env.XDG_CONFIG_HOME, "cursor", "auth.json") });
  }
  add({ store: "file", locator: join(home, ".config", "cursor", "auth.json") });
  if (platform === "darwin") {
    add({ store: "file", locator: join(home, ".cursor", "auth.json") });
    add({ store: "keychain", locator: CURSOR_KEYCHAIN_SERVICE });
  }

  return candidates;
}

export async function discover(lookup: CursorCredentialLookup = {}): Promise<UsageAccount[]> {
  const accounts: UsageAccount[] = [];
  const seenTokens = new Set<string>();
  for (const input of globalCandidates(lookup)) {
    const token = await readToken(input, lookup);
    if (!token || seenTokens.has(token)) continue;
    seenTokens.add(token);
    accounts.push(cursorAccount(token, input));
  }
  return accounts;
}

// Account identity joins global and session logins without merging different users.
export async function discoverSession(
  scope: Extract<UsageScope, { kind: "session" }>,
  platform: NodeJS.Platform = process.platform,
  readKeychain: CursorKeychainReader = readCursorAgentKeychainToken,
): Promise<UsageAccount[]> {
  if (scope.provider !== "cursor") return [];
  const cursorEnv = scope.launch ? { ...scope.env, ...scope.launch.env } : scope.env;
  const input = cursorAgentLogin(cursorEnv, platform);
  if (!input) return [];
  const token = await readToken(input, { platform, env: cursorEnv, readKeychain });
  return token ? [cursorAccount(token, input)] : [];
}

// Mirrors cursor-agent's credential store. Env credentials win over the stored login and
// can't be named by an input. AGENT_CLI_CREDENTIAL_STORE picks "file" or "memory"; by
// default macOS keeps the login in the Keychain and other platforms in auth.json.
function cursorAgentLogin(
  env: Record<string, string>,
  platform: NodeJS.Platform,
): UsageInput | null {
  if (env.CURSOR_API_KEY || env.CURSOR_AUTH_TOKEN) return null;
  const store = env.AGENT_CLI_CREDENTIAL_STORE;
  if (store === "memory") return null;
  const home = env.HOME || env.USERPROFILE || homedir();
  if (platform === "darwin") {
    return store === "file"
      ? { store: "file", locator: join(home, ".cursor", "auth.json") }
      : { store: "keychain", locator: CURSOR_KEYCHAIN_SERVICE };
  }
  if (platform === "win32") {
    return {
      store: "file",
      locator: join(env.APPDATA || join(home, "AppData", "Roaming"), "Cursor", "auth.json"),
    };
  }
  return {
    store: "file",
    locator: join(env.XDG_CONFIG_HOME || join(home, ".config"), "cursor", "auth.json"),
  };
}
