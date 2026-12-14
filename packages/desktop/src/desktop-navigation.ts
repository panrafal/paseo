import {
  buildInternalLinkRoute,
  parseInternalLink,
  type PaseoInternalLinkTarget,
} from "@getpaseo/protocol/internal-link";
import { parseNewWorkspaceDeepLink } from "./new-workspace-navigation.js";

export type DesktopNavigationTarget =
  | PaseoInternalLinkTarget
  | { kind: "new-workspace"; route: string };

export function parseDesktopDeepLink(input: unknown): DesktopNavigationTarget | null {
  if (typeof input !== "string") {
    return null;
  }
  const newWorkspaceRoute = parseNewWorkspaceDeepLink(input);
  if (newWorkspaceRoute) {
    return { kind: "new-workspace", route: newWorkspaceRoute };
  }
  return parseInternalLink(input);
}

export function findDesktopDeepLink(argv: string[]): string | null {
  return argv.find((arg) => parseDesktopDeepLink(arg) !== null) ?? null;
}

export function buildDesktopNavigationRoute(target: DesktopNavigationTarget): string {
  return target.kind === "new-workspace" ? target.route : buildInternalLinkRoute(target);
}

// macOS hands a launch link to the new process through open-url, never argv, so a
// process that loses the single-instance lock forwards it as lock data.
export function buildForwardedDeepLinkData(
  deepLink: string | null,
): { deepLink: string } | undefined {
  return deepLink ? { deepLink } : undefined;
}

export function readForwardedDeepLink(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("deepLink" in data)) {
    return null;
  }
  return typeof data.deepLink === "string" ? data.deepLink : null;
}
