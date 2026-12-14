import { test } from "../support/fixtures";
import { gotoAppShell } from "../support/helpers/app";
import { seedWorkspace, type SeededWorkspace } from "../support/helpers/seed-client";
import {
  chooseSidebarGroupingFromOpenMenu,
  cycleSidebarGroupingShortcut,
  expectSidebarGrouping,
  expectSidebarGroupingMenuSelection,
} from "../support/helpers/sidebar";

test.describe("Command center sidebar grouping", () => {
  test.describe.configure({ timeout: 120_000 });
  let shortcutWorkspace: SeededWorkspace | null = null;

  test.afterEach(async () => {
    const workspace = shortcutWorkspace;
    shortcutWorkspace = null;
    await workspace?.cleanup();
  });

  test("cycles sidebar grouping with Cmd/Ctrl+;", async ({ page }) => {
    shortcutWorkspace = await seedWorkspace({ repoPrefix: "keyboard-grouping-" });

    await gotoAppShell(page);
    await expectSidebarGrouping(page, "project");
    await cycleSidebarGroupingShortcut(page);
    await expectSidebarGrouping(page, "status");
    await cycleSidebarGroupingShortcut(page);
    await expectSidebarGrouping(page, "project");
  });

  test("keeps grouping in Display preferences and syncs it with the quick toggle", async ({
    page,
  }) => {
    shortcutWorkspace = await seedWorkspace({ repoPrefix: "menu-grouping-" });

    await gotoAppShell(page);
    await expectSidebarGroupingMenuSelection(page, "project");
    await chooseSidebarGroupingFromOpenMenu(page, "status");
    await expectSidebarGrouping(page, "status");
    await expectSidebarGroupingMenuSelection(page, "status");
  });
});
