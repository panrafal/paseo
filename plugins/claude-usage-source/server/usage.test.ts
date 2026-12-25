import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReadPlanUsage } from "./claude-code.js";
import { discover, fetchUsage } from "./usage.js";
import { inputSchema, type UsageInput } from "../shared/input.js";

function loginInput(configDir: string, account = "account"): UsageInput {
  return { command: "claude", home: configDir, configDir, accountKey: `${account}.org` };
}

/** Signs Claude Code in to an account, the way it records it in its config file. */
function signIn(configDir: string, account = "account"): void {
  writeFileSync(
    join(configDir, ".claude.json"),
    JSON.stringify({
      oauthAccount: {
        accountUuid: account,
        organizationUuid: "org",
        emailAddress: `${account}@example.test`,
      },
    }),
  );
}

let subscription: string | undefined;
beforeEach(() => {
  subscription = "Claude Pro";
});

/** Claude Code answering with this plan usage. */
function usageOf(rateLimits: unknown): ReadPlanUsage {
  return vi.fn(async () => ({
    ...(subscription ? { subscription } : {}),
    available: true,
    rateLimits,
  }));
}

function makeClaudeResponse(
  overrides: Partial<{
    five_hour: { utilization: number | string; resets_at: string };
    seven_day: { utilization: number | string; resets_at: string };
    seven_day_opus: { utilization: number | string; resets_at: string };
  }> = {},
) {
  return {
    five_hour: { utilization: 11, resets_at: "2026-06-01T21:00:00Z" },
    seven_day: { utilization: 1, resets_at: "2026-06-04T00:00:00Z" },
    seven_day_opus: { utilization: 0.5, resets_at: "2026-06-04T00:00:00Z" },
    ...overrides,
  };
}

describe("claude usage source", () => {
  let claudeHome: string;
  let read: ReadPlanUsage;
  beforeEach(() => {
    claudeHome = mkdtempSync(join(tmpdir(), "usage-claude-"));
  });
  afterEach(() => {
    rmSync(claudeHome, { recursive: true, force: true });
  });
  const usage = () => fetchUsage(loginInput(claudeHome), read);

  it("reports the plan and windows Claude Code answers with, and coerces its numbers", async () => {
    signIn(claudeHome);
    read = usageOf(
      makeClaudeResponse({
        five_hour: { utilization: "11", resets_at: "2026-06-01T21:00:00Z" },
      }),
    );

    const claude = await usage();

    expect(claude).toMatchObject({
      status: "available",
      planLabel: "Pro",
      windows: expect.arrayContaining([
        expect.objectContaining({ id: "five_hour", usedPct: 11 }),
        expect.objectContaining({ id: "weekly", usedPct: 1 }),
        expect.objectContaining({ id: "weekly_model_opus", usedPct: 0.5 }),
      ]),
    });
  });
  it("reports USD extra usage alongside rolling windows without adding a summary window", async () => {
    signIn(claudeHome);
    read = usageOf({
      ...makeClaudeResponse(),
      extra_usage: {
        is_enabled: true,
        monthly_limit: 5000,
        used_credits: 1250,
        currency: "USD",
      },
    });

    const claude = await usage();

    expect(claude.balances).toEqual([
      expect.objectContaining({
        id: "extra_usage_monthly",
        used: 12.5,
        remaining: 37.5,
        limit: 50,
        unit: "usd",
      }),
    ]);
    expect(claude.details).toContainEqual(
      expect.objectContaining({ id: "extra_usage", value: "Enabled" }),
    );
    expect(claude.windows.map((window) => window.id)).not.toContain("extra_usage_monthly");
  });

  it("reports USD extra usage as a Monthly spend summary window when rolling windows are absent", async () => {
    signIn(claudeHome);
    read = usageOf({
      extra_usage: {
        is_enabled: true,
        monthly_limit: 5000,
        used_credits: 1250,
        currency: "USD",
      },
    });

    const claude = await usage();

    expect(claude.balances).toEqual([
      expect.objectContaining({
        id: "extra_usage_monthly",
        used: 12.5,
        remaining: 37.5,
        limit: 50,
        unit: "usd",
      }),
    ]);
    expect(claude.details).toContainEqual(
      expect.objectContaining({ id: "extra_usage", value: "Enabled" }),
    );
    expect(claude.windows).toEqual([
      expect.objectContaining({
        id: "extra_usage_monthly",
        label: "Monthly spend",
        shortLabel: "mo",
        summary: true,
        usedPct: 25,
        remainingPct: 75,
        resetsAt: null,
        tone: "ok",
      }),
    ]);
  });

  it("summarizes Enterprise extra usage with a clean plan badge and without empty-window warnings", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      signIn(claudeHome);
      subscription = "Claude Enterprise";
      read = usageOf({
        five_hour: null,
        seven_day: null,
        extra_usage: {
          is_enabled: true,
          monthly_limit: 500_000,
          used_credits: 150_000,
          currency: "USD",
        },
      });

      const claude = await usage();

      expect(claude).toMatchObject({
        status: "available",
        planLabel: "Enterprise",
        windows: [
          expect.objectContaining({
            id: "extra_usage_monthly",
            label: "Monthly spend",
            shortLabel: "mo",
            summary: true,
            usedPct: 30,
            remainingPct: 70,
            resetsAt: null,
            tone: "ok",
          }),
        ],
        balances: [
          expect.objectContaining({
            id: "extra_usage_monthly",
            used: 1500,
            remaining: 3500,
            limit: 5000,
            unit: "usd",
          }),
        ],
      });
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("emits the extra usage summary window for non-USD enterprise accounts without a USD balance", async () => {
    signIn(claudeHome);
    subscription = "Claude Enterprise";
    read = usageOf({
      extra_usage: {
        is_enabled: true,
        monthly_limit: 5000,
        used_credits: 5500,
        currency: "EUR",
      },
    });

    const claude = await usage();

    expect(claude.windows).toEqual([
      expect.objectContaining({
        id: "extra_usage_monthly",
        label: "Monthly spend",
        shortLabel: "mo",
        summary: true,
        usedPct: expect.closeTo(110, 5),
        remainingPct: 0,
        tone: "danger",
      }),
    ]);
    expect(claude.balances).toEqual([]);
  });

  it("suppresses empty-window warnings when a spend-only account has a USD balance without used_credits", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      signIn(claudeHome);
      subscription = "Claude Enterprise";
      read = usageOf({
        five_hour: null,
        seven_day: null,
        extra_usage: {
          is_enabled: true,
          monthly_limit: 5000,
          used_credits: null,
          currency: "USD",
        },
      });

      const claude = await usage();

      expect(claude.windows).toEqual([]);
      expect(claude.balances).toEqual([
        expect.objectContaining({
          id: "extra_usage_monthly",
          limit: 50,
          unit: "usd",
        }),
      ]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    { is_enabled: false, monthly_limit: 5000, used_credits: 1250, currency: "USD" },
    { is_enabled: true, monthly_limit: 0, used_credits: 1250, currency: "USD" },
    { is_enabled: true, monthly_limit: 5000, used_credits: null, currency: "USD" },
    { is_enabled: true, monthly_limit: null, used_credits: 1250, currency: "USD" },
  ])("omits the extra usage summary window for %j", async (extra_usage) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      signIn(claudeHome);
      read = usageOf({ extra_usage });

      const claude = await usage();

      expect(claude.windows).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it.each(["EUR", null, undefined])(
    "does not report extra usage balances for currency %j",
    async (currency) => {
      signIn(claudeHome);
      read = usageOf({
        ...makeClaudeResponse(),
        extra_usage: { monthly_limit: 5000, used_credits: 1250, currency },
      });

      const claude = await usage();

      expect(claude.balances).toEqual([]);
    },
  );

  it("accepts a null Claude resets_at when a window has no scheduled reset", async () => {
    signIn(claudeHome);
    read = usageOf({
      five_hour: { utilization: 0, resets_at: null },
      seven_day: { utilization: 1, resets_at: "2026-06-04T00:00:00Z" },
    });

    const claude = await usage();

    expect(claude).toMatchObject({
      status: "available",
      windows: expect.arrayContaining([
        expect.objectContaining({ id: "five_hour", usedPct: 0, resetsAt: null }),
        expect.objectContaining({ id: "weekly", usedPct: 1 }),
      ]),
    });
  });
});

describe("usage bars escalate as they fill", () => {
  let claudeHome: string;

  beforeEach(() => {
    claudeHome = mkdtempSync(join(tmpdir(), "paseo-tone-claude-"));
  });

  afterEach(() => {
    rmSync(claudeHome, { recursive: true, force: true });
  });

  function claudeAt(utilization: number) {
    signIn(claudeHome);
    return fetchUsage(
      loginInput(claudeHome),
      usageOf({ seven_day: { utilization, resets_at: "2026-06-04T00:00:00Z" } }),
    );
  }

  it.each([
    [10, "ok"],
    [75, "warning"],
    [99, "danger"],
  ])("a Claude window at %s%% is %s", async (utilization, tone) => {
    const usage = await claudeAt(utilization);
    expect(usage.windows).toEqual([expect.objectContaining({ id: "weekly", tone })]);
  });
});

describe("Claude usage source scoped weekly limits", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  let claudeHome: string;

  beforeEach(() => {
    claudeHome = mkdtempSync(join(tmpdir(), "paseo-claude-limits-"));
  });

  afterEach(() => {
    rmSync(claudeHome, { recursive: true, force: true });
  });

  function fableLimit(overrides: Record<string, unknown> = {}) {
    return {
      kind: "weekly_scoped",
      group: "weekly",
      percent: 0,
      severity: "normal",
      resets_at: "2026-06-04T00:00:00Z",
      is_active: false,
      scope: { model: { id: null, display_name: "Fable" }, surface: null },
      ...overrides,
    };
  }

  function claudeProvider(body: unknown) {
    signIn(claudeHome);
    const read = usageOf(body);
    return { provider: { fetchUsage: () => fetchUsage(loginInput(claudeHome), read) } };
  }

  it("renders a scoped weekly limit as its own window", async () => {
    const { provider } = claudeProvider({
      five_hour: { utilization: 6, resets_at: "2026-06-01T21:00:00Z" },
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [fableLimit()],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows).toContainEqual(
      expect.objectContaining({ id: "weekly_model_fable", label: "Weekly · Fable" }),
    );
  });

  it("summarizes the session and weekly windows by default, not scoped ones", async () => {
    const { provider } = claudeProvider({
      five_hour: { utilization: 6, resets_at: "2026-06-01T21:00:00Z" },
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [fableLimit()],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows.map((window) => [window.id, window.summary ?? false])).toEqual([
      ["five_hour", true],
      ["weekly", true],
      ["weekly_model_fable", false],
    ]);
  });

  it("gives every window a short label for tight spaces", async () => {
    const { provider } = claudeProvider({
      five_hour: { utilization: 6, resets_at: "2026-06-01T21:00:00Z" },
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [fableLimit()],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows.map((window) => [window.id, window.shortLabel])).toEqual([
      ["five_hour", "5h"],
      ["weekly", "wk"],
      ["weekly_model_fable", "wk Fable"],
    ]);
  });

  it("renders a scoped window that is at zero and inactive", async () => {
    const { provider } = claudeProvider({
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [fableLimit({ percent: 0, is_active: false })],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows).toContainEqual(
      expect.objectContaining({ id: "weekly_model_fable", usedPct: 0, remainingPct: 100 }),
    );
  });

  it("ignores session and all-models entries so they do not duplicate the top-level windows", async () => {
    const { provider } = claudeProvider({
      five_hour: { utilization: 6, resets_at: "2026-06-01T21:00:00Z" },
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [
        { kind: "session", percent: 6, resets_at: "2026-06-01T21:00:00Z", scope: null },
        { kind: "weekly_all", percent: 23, resets_at: "2026-06-04T00:00:00Z", scope: null },
        fableLimit(),
      ],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows.map((window) => window.id)).toEqual([
      "five_hour",
      "weekly",
      "weekly_model_fable",
    ]);
  });

  it("labels a surface-scoped limit from its surface name", async () => {
    const { provider } = claudeProvider({
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [
        fableLimit({ scope: { model: null, surface: { id: "code", display_name: "Code" } } }),
      ],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows).toContainEqual(
      expect.objectContaining({ id: "weekly_surface_code", label: "Weekly · Code" }),
    );
  });

  it("skips a scoped limit with no resolvable label rather than rendering an unlabelled bar", async () => {
    const { provider } = claudeProvider({
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [fableLimit({ scope: { model: { id: null, display_name: null }, surface: null } })],
    });

    const usage = await provider.fetchUsage();

    expect(usage.windows.map((window) => window.id)).toEqual(["weekly"]);
    expect(console.warn).toHaveBeenCalled();
  });

  // Regression: an additive section must never take down data that already parsed.
  it("keeps the top-level windows when a limits entry is malformed", async () => {
    const { provider } = claudeProvider({
      five_hour: { utilization: 6, resets_at: "2026-06-01T21:00:00Z" },
      seven_day: { utilization: 23, resets_at: "2026-06-04T00:00:00Z" },
      limits: [{ percent: "not-a-kind" }, fableLimit()],
    });

    const usage = await provider.fetchUsage();

    expect(usage.status).toBe("available");
    expect(usage.windows.map((window) => window.id)).toEqual([
      "five_hour",
      "weekly",
      "weekly_model_fable",
    ]);
    expect(console.warn).toHaveBeenCalled();
  });

  it("warns when a successful response describes no windows at all", async () => {
    const { provider } = claudeProvider({ limits: [] });

    const usage = await provider.fetchUsage();

    expect(usage.windows).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith(
      "Claude usage response parsed but produced no windows",
    );
  });
});
/**
 * The reconciliation matrix.
 *
 * Four review rounds on PR #2303 each found a different hole in how the two
 * representations of one scoped limit get combined, because each fix was tested against
 * the case that was reported rather than the space of cases. This walks the space:
 * every combination of which representation carries the limit, whether the `limits[]`
 * entry supplies values, and whether the two descriptions denote the same limit at all.
 */

describe("Claude usage source scoped limit reconciliation", () => {
  let claudeHome: string;

  beforeEach(() => {
    claudeHome = mkdtempSync(join(tmpdir(), "paseo-claude-matrix-"));
  });

  afterEach(() => {
    rmSync(claudeHome, { recursive: true, force: true });
  });

  const RESETS = "2026-06-04T00:00:00Z";

  function scoped(scope: unknown, percent: number | null = 30, resetsAt: string | null = RESETS) {
    return { kind: "weekly_scoped", percent, resets_at: resetsAt, scope };
  }

  const model = (name: string | null, id: string | null = null) => ({
    model: { id, display_name: name },
    surface: null,
  });
  const surface = (name: string | null, id: string | null = null) => ({
    model: null,
    surface: { id, display_name: name },
  });

  async function windowsFor(body: Record<string, unknown>) {
    signIn(claudeHome);
    const usage = await fetchUsage(loginInput(claudeHome), usageOf(body));
    return usage.windows;
  }

  it("which representation carries the limit: legacy only", async () => {
    const windows = await windowsFor({
      seven_day_omelette: { utilization: 12, resets_at: RESETS },
    });
    expect(windows).toEqual([
      expect.objectContaining({
        id: "weekly_model_omelette",
        label: "Weekly · Omelette",
        usedPct: 12,
      }),
    ]);
  });

  it("which representation carries the limit: limits[] only", async () => {
    const windows = await windowsFor({ limits: [scoped(model("Fable"), 2)] });
    expect(windows).toEqual([
      expect.objectContaining({
        id: "weekly_model_fable",
        label: "Weekly · Fable",
        usedPct: 2,
      }),
    ]);
  });

  it("which representation carries the limit: both, same limit — one bar, scoped identity", async () => {
    const windows = await windowsFor({
      seven_day_omelette: { utilization: 12, resets_at: RESETS },
      limits: [scoped(model("Omelette"), 30)],
    });
    expect(windows).toEqual([
      expect.objectContaining({ id: "weekly_model_omelette", usedPct: 30 }),
    ]);
  });

  it("which representation carries the limit: both, different limits — two bars", async () => {
    const windows = await windowsFor({
      seven_day_opus: { utilization: 8, resets_at: RESETS },
      limits: [scoped(model("Fable"), 2)],
    });
    expect(windows.map((w) => w.id)).toEqual(["weekly_model_opus", "weekly_model_fable"]);
  });

  it("which representation carries the limit: neither", async () => {
    const windows = await windowsFor({ seven_day: { utilization: 23, resets_at: RESETS } });
    expect(windows.map((w) => w.id)).toEqual(["weekly"]);
  });

  const legacy = { seven_day_omelette: { utilization: 12, resets_at: RESETS } };

  it("value fallback when the scoped entry is sparse: scoped values win when present", async () => {
    const windows = await windowsFor({
      ...legacy,
      limits: [scoped(model("Omelette"), 30, "2026-06-09T00:00:00Z")],
    });
    expect(windows[0]).toMatchObject({ usedPct: 30, resetsAt: "2026-06-09T00:00:00Z" });
  });

  it("value fallback when the scoped entry is sparse: percentage falls back per field", async () => {
    const windows = await windowsFor({
      ...legacy,
      limits: [scoped(model("Omelette"), null, "2026-06-09T00:00:00Z")],
    });
    expect(windows[0]).toMatchObject({ usedPct: 12, resetsAt: "2026-06-09T00:00:00Z" });
  });

  it("value fallback when the scoped entry is sparse: reset time falls back per field", async () => {
    const windows = await windowsFor({
      ...legacy,
      limits: [scoped(model("Omelette"), 30, null)],
    });
    expect(windows[0]).toMatchObject({ usedPct: 30, resetsAt: RESETS });
  });

  it("value fallback when the scoped entry is sparse: both fall back when the scoped entry only names the limit", async () => {
    const windows = await windowsFor({
      ...legacy,
      limits: [scoped(model("Omelette"), null, null)],
    });
    expect(windows[0]).toMatchObject({ usedPct: 12, resetsAt: RESETS });
  });

  it("value fallback when the scoped entry is sparse: stays empty when neither side has a value", async () => {
    const windows = await windowsFor({ limits: [scoped(model("Fable"), null, null)] });
    expect(windows[0]).toMatchObject({ id: "weekly_model_fable", usedPct: null });
  });

  it("identity: a surface never matches a legacy model window of the same name", async () => {
    const windows = await windowsFor({
      seven_day_omelette: { utilization: 12, resets_at: RESETS },
      limits: [scoped(surface("Omelette"), 30)],
    });
    expect(windows.map((w) => w.id)).toEqual(["weekly_model_omelette", "weekly_surface_omelette"]);
    expect(windows[0]).toMatchObject({ usedPct: 12 });
    expect(windows[1]).toMatchObject({ usedPct: 30 });
  });

  it("identity: a model and a surface of the same name stay apart", async () => {
    const windows = await windowsFor({
      limits: [scoped(model("Code"), 4), scoped(surface("Code"), 9)],
    });
    expect(windows.map((w) => w.id)).toEqual(["weekly_model_code", "weekly_surface_code"]);
  });

  it("identity: ids decide when both sides have one", async () => {
    const windows = await windowsFor({
      limits: [
        scoped(model("Fable-Pro", "fable-pro"), 4),
        scoped(model("Fable_Pro", "fable_pro"), 9),
      ],
    });
    expect(windows.map((w) => w.id)).toEqual(["weekly_model_fable-pro", "weekly_model_fable_pro"]);
  });

  it("identity: names decide when ids are absent, so indistinguishable entries merge", async () => {
    const windows = await windowsFor({
      limits: [scoped(model("Fable Pro"), 4), scoped(model("Fable-Pro"), 9)],
    });
    expect(windows).toEqual([
      expect.objectContaining({ id: "weekly_model_fable_pro", usedPct: 9 }),
    ]);
  });

  it("identity: a renamed scope keeps its id when the API supplies one", async () => {
    const before = await windowsFor({ limits: [scoped(model("Fable", "fable"), 2)] });
    const after = await windowsFor({ limits: [scoped(model("Fable 5", "fable"), 2)] });
    expect(before[0]?.id).toBe("weekly_model_fable");
    expect(after[0]?.id).toBe("weekly_model_fable");
    expect(after[0]?.label).toBe("Weekly · Fable 5");
  });

  it("identity: a limit keeps one id whichever representation carries it", async () => {
    const viaLegacy = await windowsFor({
      seven_day_omelette: { utilization: 12, resets_at: RESETS },
    });
    const viaLimits = await windowsFor({ limits: [scoped(model("Omelette"), 12)] });
    expect(viaLegacy[0]?.id).toBe(viaLimits[0]?.id);
  });

  it("ordering and unscoped windows: puts session and weekly ahead of the scoped bars", async () => {
    const windows = await windowsFor({
      five_hour: { utilization: 6, resets_at: RESETS },
      seven_day: { utilization: 23, resets_at: RESETS },
      seven_day_opus: { utilization: 8, resets_at: RESETS },
      limits: [
        { kind: "session", percent: 6, resets_at: RESETS, scope: null },
        { kind: "weekly_all", percent: 23, resets_at: RESETS, scope: null },
        scoped(model("Fable"), 2),
      ],
    });
    expect(windows.map((w) => w.id)).toEqual([
      "five_hour",
      "weekly",
      "weekly_model_opus",
      "weekly_model_fable",
    ]);
  });
});

it("skips the local Claude login for env-token overrides and wrapper commands while keeping custom CLAUDE_CONFIG_DIR profiles", async () => {
  const home = mkdtempSync(join(tmpdir(), "claude-wrapper-guard-"));
  const defaultDir = join(home, ".claude");
  const customDir = join(home, "work-profile");
  try {
    mkdirSync(defaultDir, { recursive: true });
    mkdirSync(customDir, { recursive: true });
    signIn(home, "default-account");
    // The default login lives beside ~/.claude, not in it.
    signIn(defaultDir, "not-the-default");
    signIn(customDir, "work-account");
    const lookup = { home, env: { HOME: home } };

    // Baseline: default binary and custom CLAUDE_CONFIG_DIR profile both work.
    expect(
      await discover(
        {
          kind: "session",
          provider: "claude",
          env: { HOME: home, CLAUDE_CONFIG_DIR: customDir },
          launch: {
            command: "/opt/claude-nightly/claude",
            args: [],
            env: { HOME: home, CLAUDE_CONFIG_DIR: customDir },
          },
        },
        lookup,
      ),
    ).toEqual([
      expect.objectContaining({
        key: "work-account.org",
        label: "work-account@example.test",
      }),
    ]);

    // Session scope suppresses disk fallback for env tokens, foreign endpoints, and wrapper commands,
    // including when those overrides arrive via scope.launch.env while scope.env is sanitized.
    for (const override of [
      { env: { CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-setup" } },
      { env: { ANTHROPIC_API_KEY: "sk-ant-api03-key" } },
      { env: { ANTHROPIC_AUTH_TOKEN: "bearer-proxy-token" } },
      { env: { ANTHROPIC_BASE_URL: "https://llm-proxy.example" } },
      { env: { CLAUDE_CODE_USE_BEDROCK: "1" } },
      { env: { CLAUDE_CODE_USE_VERTEX: "true" } },
      { env: { CLAUDE_CODE_USE_FOUNDRY: "yes" } },
      {
        launch: {
          command: "claude",
          args: [],
          env: {
            HOME: home,
            CLAUDE_CONFIG_DIR: customDir,
            ANTHROPIC_BASE_URL: "https://llm-proxy.example",
          },
        },
      },
      {
        launch: {
          command: "claude",
          args: [],
          env: {
            HOME: home,
            CLAUDE_CONFIG_DIR: customDir,
            CLAUDE_CODE_USE_BEDROCK: "1",
          },
        },
      },
      {
        launch: {
          command: "claude",
          args: [],
          env: {
            HOME: home,
            CLAUDE_CONFIG_DIR: customDir,
            ANTHROPIC_API_KEY: "sk-ant-api03-key",
          },
        },
      },
      {
        launch: {
          command: "/opt/homebrew/bin/teamcodex",
          args: ["run", "--"],
          env: { HOME: home },
        },
      },
      {
        launch: {
          command: "/usr/local/bin/claude-proxy-wrapper",
          args: [],
          env: { HOME: home, CLAUDE_CONFIG_DIR: customDir },
        },
      },
    ]) {
      const env = { HOME: home, ...override.env };
      expect(
        await discover(
          {
            kind: "session",
            provider: "claude",
            env,
            ...(override.launch ? { launch: override.launch } : {}),
          },
          lookup,
        ),
      ).toEqual([]);
    }

    // First-party Anthropic base URL (with optional trailing slash) keeps local usage auth.
    for (const baseUrl of ["https://api.anthropic.com", "https://api.anthropic.com/"]) {
      expect(
        await discover(
          {
            kind: "session",
            provider: "claude",
            env: { HOME: home, CLAUDE_CONFIG_DIR: customDir },
            launch: {
              command: "claude",
              args: [],
              env: { HOME: home, CLAUDE_CONFIG_DIR: customDir, ANTHROPIC_BASE_URL: baseUrl },
            },
          },
          lookup,
        ),
      ).toEqual([
        expect.objectContaining({
          key: "work-account.org",
          label: "work-account@example.test",
        }),
      ]);
    }

    // Global scope also suppresses local Claude disk fallback when configured provider uses a wrapper or env token.
    expect(
      await discover(
        {
          kind: "global",
          launch: {
            command: "/opt/homebrew/bin/teamcodex",
            args: ["run", "--"],
            env: { HOME: home },
          },
        },
        lookup,
      ),
    ).toEqual([]);
    expect(
      await discover(
        {
          kind: "global",
          launch: {
            command: "claude",
            args: [],
            env: { HOME: home, CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-setup" },
          },
        },
        lookup,
      ),
    ).toEqual([]);
    expect(
      await discover(
        { kind: "global" },
        { ...lookup, env: { HOME: home, CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-setup" } },
      ),
    ).toEqual([]);
    expect(
      await discover(
        { kind: "global" },
        { ...lookup, env: { HOME: home, ANTHROPIC_API_KEY: "sk-ant-api03-key" } },
      ),
    ).toEqual([]);

    // #11529: harmless flags on stock claude (e.g. --chrome, -p, -c) keep local usage auth.
    for (const launch of [
      { command: "claude", args: ["--chrome"], env: { HOME: home } },
      {
        command: "C:\\Users\\alice\\.local\\bin\\claude.exe",
        args: ["--chrome", "--verbose"],
        env: { HOME: home },
      },
      {
        command: "/opt/claude-nightly/claude",
        args: ["--model", "sonnet", "-p", "-c"],
        env: { HOME: home },
      },
    ]) {
      expect(
        await discover(
          { kind: "session", provider: "claude", env: { HOME: home }, launch },
          lookup,
        ),
      ).toEqual([expect.objectContaining({ key: "default-account.org" })]);
      expect(await discover({ kind: "global", launch }, lookup)).toEqual([
        expect.objectContaining({ key: "default-account.org" }),
      ]);
    }

    // Stock claude with account/settings-switching flags remains isolated.
    for (const args of [
      ["--settings", "/tmp/alt-settings.json"],
      ["--settings=/tmp/alt-settings.json"],
      ["--setting-sources", "project,local"],
      ["--setting-sources=local"],
      ["--bare"],
      ["--chrome", "--bare"],
    ]) {
      const launch = { command: "claude", args, env: { HOME: home } };
      expect(
        await discover(
          { kind: "session", provider: "claude", env: { HOME: home }, launch },
          lookup,
        ),
      ).toEqual([]);
      expect(await discover({ kind: "global", launch }, lookup)).toEqual([]);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

describe("Claude login discovery", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "usage-home-"));
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    vi.restoreAllMocks();
  });
  const lookup = () => ({ home, env: { HOME: home } });

  it.each([
    ["no config file", undefined],
    ["a config without a claude.ai login", JSON.stringify({ oauthAccount: null })],
    ["an unrelated config", JSON.stringify({ projects: {} })],
  ])("finds no login with %s", async (_name, config) => {
    if (config !== undefined) writeFileSync(join(home, ".claude.json"), config);
    expect(await discover({ kind: "global" }, lookup())).toEqual([]);
  });

  it("identifies the login from Claude Code's config, without credentials or the network", async () => {
    const network = vi.spyOn(globalThis, "fetch");
    signIn(home);
    // A login Paseo must not open.
    mkdirSync(join(home, ".claude"));
    writeFileSync(join(home, ".claude", ".credentials.json"), "not json");

    const accounts = await discover({ kind: "global" }, lookup());

    expect(accounts).toEqual([
      {
        key: "account.org",
        label: "account@example.test",
        harness: "Claude",
        provider: "claude",
        input: { command: "claude", home, accountKey: "account.org" },
      },
    ]);
    expect(inputSchema.parse(accounts[0]?.input)).toEqual(accounts[0]?.input);
    expect(network).not.toHaveBeenCalled();
  });

  it("gives an agent and its host the same login, so they share one report", async () => {
    signIn(home);
    const launch = { command: "claude", args: [], env: { HOME: home, PASEO_AGENT_ID: "agent-1" } };
    const session = await discover({
      kind: "session",
      provider: "claude",
      env: launch.env,
      launch,
      offline: true,
    });
    expect(session).toEqual(await discover({ kind: "global" }, lookup()));
  });

  it("ignores Anthropic logins of other harnesses", async () => {
    signIn(home);
    mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(
      join(home, ".pi", "agent", "auth.json"),
      JSON.stringify({ anthropic: { type: "oauth", access: "pi-token" } }),
    );
    for (const provider of ["pi", "omp", "opencode"])
      expect(await discover({ kind: "session", provider, env: { HOME: home } })).toEqual([]);
    expect(await discover({ kind: "global" }, lookup())).toHaveLength(1);
  });

  it("fails on a half-written config instead of reading it as a logout", async () => {
    writeFileSync(join(home, ".claude.json"), '{"oauthAccount":');
    await expect(discover({ kind: "global" }, lookup())).rejects.toThrow("could not be parsed");
  });
});

describe("a login Claude Code cannot report on", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "usage-failing-"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("does not read usage for another account", async () => {
    signIn(home, "other");
    const read = usageOf({});
    await expect(fetchUsage(loginInput(home), read)).rejects.toThrow("different account");
    rmSync(join(home, ".claude.json"));
    await expect(fetchUsage(loginInput(home), read)).rejects.toThrow("no longer signed in");
    expect(read).not.toHaveBeenCalled();
  });

  it("has no quota when plan limits do not apply", async () => {
    signIn(home);
    expect(
      await fetchUsage(loginInput(home), async () => ({ available: false, rateLimits: null })),
    ).toMatchObject({ status: "unavailable", problem: { kind: "no_quota" } });
  });

  it.each([
    ["a failed start", async () => Promise.reject(new Error("spawn claude ENOENT")), "ENOENT"],
    ["no answer", async () => ({ available: true, rateLimits: null }), "could not read"],
    [
      "an unknown answer",
      async () => ({ available: true, rateLimits: { five_hour: "full" } }),
      "unknown format",
    ],
  ] satisfies Array<[string, ReadPlanUsage, string]>)(
    "after %s, waits before starting Claude Code again",
    async (_name, read, message) => {
      signIn(home);
      expect(await fetchUsage(loginInput(home), read, () => 0)).toEqual({
        status: "error",
        error: expect.stringContaining(message),
        retryAt: "1970-01-01T00:15:00.000Z",
      });
    },
  );
});
