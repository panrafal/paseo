import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { resolveCodexGitWritableRoot, withCodexWritableRoot } from "./git-writable-root.js";

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-C", cwd, ...args], { stdio: "ignore" });
}

describe("resolveCodexGitWritableRoot", () => {
  let root: string;

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "codex-git-root-")));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  test("returns the .git directory of a main checkout, from any subdirectory", async () => {
    const repo = path.join(root, "repo");
    mkdirSync(path.join(repo, "src"), { recursive: true });
    git(repo, "init", "-q");

    expect(await resolveCodexGitWritableRoot(path.join(repo, "src"))).toBe(path.join(repo, ".git"));
  });

  test("returns the worktree's own git directory, not the shared one", async () => {
    const repo = path.join(root, "repo");
    mkdirSync(repo);
    git(repo, "init", "-q");
    git(
      repo,
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    );
    const worktree = path.join(root, "wt");
    git(repo, "worktree", "add", "-q", worktree);

    expect(await resolveCodexGitWritableRoot(worktree)).toBe(
      path.join(repo, ".git", "worktrees", "wt"),
    );
  });

  test("returns null outside a git repository", async () => {
    const plain = path.join(root, "plain");
    mkdirSync(plain);
    // Keep git from finding a repository above the temp dir.
    process.env.GIT_CEILING_DIRECTORIES = root;
    try {
      expect(await resolveCodexGitWritableRoot(plain)).toBeNull();
    } finally {
      delete process.env.GIT_CEILING_DIRECTORIES;
    }
  });

  test("returns null when git fails", async () => {
    expect(await resolveCodexGitWritableRoot(path.join(root, "missing"))).toBeNull();
  });
});

describe("withCodexWritableRoot", () => {
  test("appends the root to the configured writable roots", () => {
    expect(
      withCodexWritableRoot(
        { type: "workspaceWrite", networkAccess: true, writableRoots: ["/cache"] },
        "/repo/.git",
      ),
    ).toEqual({
      type: "workspaceWrite",
      networkAccess: true,
      writableRoots: ["/cache", "/repo/.git"],
    });
  });

  test("does not list a root twice", () => {
    const policy = { type: "workspaceWrite", writableRoots: ["/repo/.git"] };
    expect(withCodexWritableRoot(policy, "/repo/.git")).toBe(policy);
  });

  test.each([{ type: "readOnly" }, { type: "dangerFullAccess" }])(
    "leaves a $type policy alone",
    (policy) => {
      expect(withCodexWritableRoot(policy, "/repo/.git")).toBe(policy);
    },
  );

  test("leaves the policy alone without a root", () => {
    const policy = { type: "workspaceWrite", writableRoots: [] };
    expect(withCodexWritableRoot(policy, null)).toBe(policy);
  });
});
