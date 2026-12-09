import { execCommand } from "../../../../utils/spawn.js";

const GIT_DIR_TIMEOUT_MS = 5_000;

/**
 * The git directory of the checkout at `cwd`, for a Codex `workspace-write` sandbox to list as a
 * writable root. Codex keeps a repository's git metadata read-only unless that exact directory is
 * a writable root: listing `<repo>/.git` does not open `<repo>/.git/worktrees/<name>` for a linked
 * worktree, so the agent's own git directory is the narrowest path that lets it fetch and commit.
 *
 * Returns null outside a git repository or when git fails; the agent then starts without it.
 */
export async function resolveCodexGitWritableRoot(cwd: string): Promise<string | null> {
  try {
    const { stdout } = await execCommand(
      "git",
      ["-C", cwd, "rev-parse", "--path-format=absolute", "--git-dir"],
      { timeout: GIT_DIR_TIMEOUT_MS },
    );
    const gitDir = stdout.trim();
    return gitDir.length > 0 ? gitDir : null;
  } catch {
    return null;
  }
}

/** Adds `root` to a `workspaceWrite` sandbox policy, keeping the roots it already lists. */
export function withCodexWritableRoot(
  policy: Record<string, unknown>,
  root: string | null,
): Record<string, unknown> {
  if (!root || policy.type !== "workspaceWrite") return policy;
  const roots = Array.isArray(policy.writableRoots) ? policy.writableRoots : [];
  if (roots.includes(root)) return policy;
  return { ...policy, writableRoots: [...roots, root] };
}
