import { QueryClientProvider } from "@tanstack/react-query";
import type { ProjectIconProps } from "@getpaseo/plugin/client/ui";
import { useMemo, type ReactElement } from "react";
import { ProjectIconView } from "@/components/project-icon-view";
import { queryClient } from "@/data/query-client";
import { createProjectIconTarget } from "@/projects/icon-target";
import { useProjectIcons } from "@/projects/icons";
import { resolveHostProjectViewKey } from "@/projects/workspace-structure";
import { useSessionStore } from "@/stores/session-store";
import { projectIconPlaceholderLabelFromDisplayName } from "@/utils/project-display-name";

const SIDEBAR_ICON_SIZE = 16;
const SIDEBAR_INITIAL_SIZE = 9;

/**
 * The kit `ProjectIcon`: the image Paseo found or the user chose for the project, else the colored
 * square with its initial, exactly as the default sidebar draws it.
 */
export function ProjectIcon({ project, size = SIDEBAR_ICON_SIZE }: ProjectIconProps) {
  // Icons live in the app's query cache, shared with every app surface, not in the plugin's.
  return (
    <QueryClientProvider client={queryClient}>
      <HostProjectIcon hostId={project.hostId} projectId={project.id} size={size} />
    </QueryClientProvider>
  );
}

function HostProjectIcon({
  hostId,
  projectId,
  size,
}: {
  hostId: string;
  projectId: string;
  size: number;
}): ReactElement | null {
  const hostProjects = useSessionStore((state) => state.sessions[hostId]?.projects);
  const project = hostProjects?.get(projectId) ?? null;
  const viewKey = useMemo(
    () =>
      project && hostProjects
        ? resolveHostProjectViewKey({
            serverId: hostId,
            project,
            hostProjects: hostProjects.values(),
          })
        : null,
    [hostId, hostProjects, project],
  );
  const targets = useMemo(() => {
    if (!project || !viewKey) return [];
    const target = createProjectIconTarget({
      projectViewKey: viewKey,
      placement: {
        serverId: hostId,
        projectId: project.projectId,
        iconWorkingDir: project.projectRootPath,
        customIconRevision: project.projectCustomIconRevision,
        iconRevision: project.projectIconRevision,
      },
    });
    return target ? [target] : [];
  }, [hostId, project, viewKey]);
  const icons = useProjectIcons({ projects: targets });
  const textStyle = useMemo(
    () => ({ fontSize: Math.round((size * SIDEBAR_INITIAL_SIZE) / SIDEBAR_ICON_SIZE) }),
    [size],
  );
  if (!project || !viewKey) return null;
  const displayName = project.projectCustomName ?? project.projectDisplayName;
  const initial = projectIconPlaceholderLabelFromDisplayName(displayName).charAt(0).toUpperCase();
  return (
    <ProjectIconView
      iconDataUri={icons.get(viewKey) ?? null}
      initial={initial}
      projectViewKey={viewKey}
      size={size}
      textStyle={textStyle}
    />
  );
}
