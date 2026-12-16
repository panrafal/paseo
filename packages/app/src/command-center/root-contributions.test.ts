import { describe, expect, it } from "vitest";
import type { SidebarGroupMode } from "@/stores/sidebar-view-store";
import type { CommandCenterContribution, CommandCenterIconProps } from "./contributions";
import { buildContributionSections } from "./results";
import {
  buildGroupingContribution,
  buildSidebarPresetContributions,
  buildThemeSublistContribution,
  type GroupingCommandCenterSource,
  type SidebarPresetsCommandCenterSource,
  type ThemeCommandCenterSource,
} from "./root-contributions";
import { COMMAND_CENTER_THEMES_SUBLIST_ID } from "./sublist";

function ProjectIcon(_props: CommandCenterIconProps) {
  return null;
}

function StatusIcon(_props: CommandCenterIconProps) {
  return null;
}

function source(groupMode: SidebarGroupMode): {
  value: GroupingCommandCenterSource;
  applied: SidebarGroupMode[];
} {
  const applied: SidebarGroupMode[] = [];
  return {
    value: {
      groupMode,
      labels: {
        section: "Actions",
        groupByProject: "Group by project",
        groupByStatus: "Group by status",
      },
      icons: { project: ProjectIcon, status: StatusIcon },
      shortcutKeys: [["mod", ";"]],
      setGroupMode: (mode) => applied.push(mode),
    },
    applied,
  };
}

describe("grouping command center contribution", () => {
  it("offers status while grouped by project", () => {
    const fixture = source("project");
    const contribution = buildGroupingContribution(fixture.value);

    expect(contribution.presentation).toMatchObject({
      title: "Group by status",
      icon: StatusIcon,
      shortcutKeys: [["mod", ";"]],
    });

    contribution.run?.();
    expect(fixture.applied).toEqual(["status"]);
  });

  it("offers project while grouped by status", () => {
    const fixture = source("status");
    const contribution = buildGroupingContribution(fixture.value);

    expect(contribution.presentation).toMatchObject({
      title: "Group by project",
      icon: ProjectIcon,
    });

    contribution.run?.();
    expect(fixture.applied).toEqual(["project"]);
  });

  it("keeps a stable id across both modes so the registry tiebreak never moves", () => {
    expect(buildGroupingContribution(source("project").value).id).toBe(
      buildGroupingContribution(source("status").value).id,
    );
  });

  it("stays out of the default empty-query list", () => {
    for (const mode of ["project", "status"] as const) {
      const contribution = buildGroupingContribution(source(mode).value);
      expect(contribution.visibility).toBe("query");
      expect(contribution.group).toBe("actions");
      // 6 is keyboard-shortcuts and 7 belongs to the workspace actions in #3013.
      expect(contribution.rank).toBe(8);
    }
  });
});

function ThemeTriggerIcon(_props: CommandCenterIconProps) {
  return null;
}

function ThemeOptionIcon(_props: CommandCenterIconProps) {
  return null;
}

function selected(contribution: CommandCenterContribution): boolean {
  return contribution.presentation.kind === "choice" ? contribution.presentation.selected : false;
}

function matchIds(contributions: readonly CommandCenterContribution[], query: string): string[] {
  const sections = buildContributionSections(contributions, query, {
    includeQueryOnly: true,
    hideSectionTitle: true,
  });
  return sections.flatMap((section) => section.results.map((result) => result.id));
}

function requireItemsSublist(
  contribution: CommandCenterContribution,
): Extract<NonNullable<CommandCenterContribution["sublist"]>, { kind: "items" }> {
  expect(contribution.sublist?.kind).toBe("items");
  if (contribution.sublist?.kind !== "items") {
    throw new Error(`Expected items sublist on ${contribution.id}`);
  }
  return contribution.sublist;
}

describe("theme command center contribution", () => {
  function themeSource(): {
    value: ThemeCommandCenterSource;
    selectedIds: string[];
  } {
    const selectedIds: string[] = [];
    return {
      value: {
        labels: {
          section: "Actions",
          changeTheme: "Change theme",
          placeholder: "Search themes...",
          themeKeyword: "Theme",
          searchKeywords: "theme change theme switch theme appearance color",
        },
        icon: ThemeTriggerIcon,
        options: [
          {
            key: "built-in:auto",
            id: "auto",
            label: "System",
            keywords: ["auto", "system"],
            icon: ThemeOptionIcon,
            selected: false,
            select: () => selectedIds.push("auto"),
          },
          {
            key: "built-in:dark",
            id: "dark",
            label: "Dark",
            keywords: ["dark"],
            icon: ThemeOptionIcon,
            selected: true,
            select: () => selectedIds.push("dark"),
          },
          {
            key: "built-in:pureBlack",
            id: "pureBlack",
            label: "Pure black",
            keywords: ["pureBlack", "dark"],
            icon: ThemeOptionIcon,
            selected: false,
            select: () => selectedIds.push("pureBlack"),
          },
          {
            key: "plugin:catppuccin/theme/mocha",
            id: "catppuccin/theme/mocha",
            label: "Catppuccin Mocha",
            keywords: ["dark", "catppuccin/theme/mocha"],
            icon: ThemeOptionIcon,
            selected: false,
            select: () => selectedIds.push("catppuccin/theme/mocha"),
          },
        ],
      },
      selectedIds,
    };
  }

  it("exposes Change theme as an always-visible sub-list showing the active theme", () => {
    const fixture = themeSource();
    const contribution = buildThemeSublistContribution(fixture.value);

    expect(contribution).toMatchObject({
      id: "change-theme",
      group: "actions",
      groupRank: 0,
      visibility: "always",
      presentation: {
        kind: "action",
        title: "Change theme",
        value: "Dark",
        sectionTitle: "Actions",
        icon: ThemeTriggerIcon,
        testId: "command-center-change-theme",
      },
    });
    const sublist = requireItemsSublist(contribution);
    expect(sublist.id).toBe(COMMAND_CENTER_THEMES_SUBLIST_ID);
    expect(sublist.title).toBe("Change theme");
    expect(sublist.placeholder).toBe("Search themes...");
    expect(
      sublist.items.map((item) => ({
        id: item.id,
        selected: selected(item),
        testId: item.presentation.testId,
      })),
    ).toEqual([
      { id: "themes:built-in:auto", selected: false, testId: "command-center-theme-auto" },
      { id: "themes:built-in:dark", selected: true, testId: "command-center-theme-dark" },
      {
        id: "themes:built-in:pureBlack",
        selected: false,
        testId: "command-center-theme-pureBlack",
      },
      {
        id: "themes:plugin:catppuccin/theme/mocha",
        selected: false,
        testId: "command-center-theme-catppuccin/theme/mocha",
      },
    ]);
  });

  it("keeps individual theme names out of top-level search and filters them inside the sub-list", () => {
    const fixture = themeSource();
    const contribution = buildThemeSublistContribution(fixture.value);

    expect(buildContributionSections([contribution], "mocha")).toEqual([]);
    expect(buildContributionSections([contribution], "theme").map((s) => s.results[0]?.id)).toEqual(
      ["change-theme"],
    );

    const sublist = requireItemsSublist(contribution);
    expect(matchIds(sublist.items, "pure")).toEqual(["themes:built-in:pureBlack"]);
    expect(matchIds(sublist.items, "dark")[0]).toBe("themes:built-in:dark");
  });

  it("invokes select even when choosing an entry already marked active (e.g. System fallback)", () => {
    const fixture = themeSource();
    const contribution = buildThemeSublistContribution(fixture.value);
    const sublist = requireItemsSublist(contribution);

    sublist.items[1].run?.();
    sublist.items[2].run?.();
    sublist.items[3].run?.();
    expect(fixture.selectedIds).toEqual(["dark", "pureBlack", "catppuccin/theme/mocha"]);
  });
});

function presetSource(overrides: Partial<SidebarPresetsCommandCenterSource> = {}): {
  value: SidebarPresetsCommandCenterSource;
  calls: string[];
} {
  const calls: string[] = [];
  return {
    value: {
      presets: [
        { id: "a", name: "Bugs" },
        { id: "b", name: "Release" },
      ],
      activePresetId: null,
      activePresetModified: false,
      hasActiveFilters: false,
      labels: {
        group: "Sidebar presets",
        save: "Save sidebar preset…",
        update: (name) => `Update ${name}`,
        clearFilters: "Clear sidebar filters",
      },
      icons: {},
      applyPreset: (id) => calls.push(`apply:${id}`),
      openCreateDialog: () => calls.push("create"),
      updateActivePreset: () => calls.push("update"),
      clearFilters: () => calls.push("clear"),
      ...overrides,
    },
    calls,
  };
}

describe("sidebar preset command center contributions", () => {
  it("lists every preset as a choice and always offers saving", () => {
    const fixture = presetSource();
    const contributions = buildSidebarPresetContributions(fixture.value);

    expect(contributions.map((entry) => entry.id)).toEqual([
      "sidebar-preset:a",
      "sidebar-preset:b",
      "sidebar-preset-save",
    ]);
    expect(contributions[0]?.presentation).toMatchObject({
      kind: "choice",
      path: ["Sidebar presets", "Bugs"],
      selected: false,
    });

    void contributions[1]?.run?.();
    void contributions[2]?.run?.();
    expect(fixture.calls).toEqual(["apply:b", "create"]);
  });

  it("ticks the active preset until the sidebar drifts from it", () => {
    const clean = buildSidebarPresetContributions(presetSource({ activePresetId: "a" }).value);
    expect(clean[0]?.presentation).toMatchObject({ selected: true });
    expect(clean.map((entry) => entry.id)).toContain("sidebar-preset-clear-filters");
    expect(clean.map((entry) => entry.id)).not.toContain("sidebar-preset-update");

    const drifted = buildSidebarPresetContributions(
      presetSource({ activePresetId: "a", activePresetModified: true }).value,
    );
    expect(drifted[0]?.presentation).toMatchObject({ selected: false });
    const update = drifted.find((entry) => entry.id === "sidebar-preset-update");
    expect(update?.presentation).toMatchObject({ title: "Update Bugs" });
  });

  it("offers clearing filters only when something is filtered", () => {
    const ids = (input: SidebarPresetsCommandCenterSource) =>
      buildSidebarPresetContributions(input).map((entry) => entry.id);
    expect(ids(presetSource().value)).not.toContain("sidebar-preset-clear-filters");
    expect(ids(presetSource({ hasActiveFilters: true }).value)).toContain(
      "sidebar-preset-clear-filters",
    );
  });
});
