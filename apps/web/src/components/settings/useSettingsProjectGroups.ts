import { useMessages } from "gt-react";
import { useClientSettings } from "../../hooks/useSettings";
import {
  buildSidebarProjectSnapshots,
  findUnifiedScratchGroup,
  type SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { useProjetosDaPessoa } from "../../joca/sidebar/foraDosChats";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";

export function useSettingsProjectGroups() {
  const projects = useProjetosDaPessoa();
  // Avoid object selector identities that rebuild groups and every settings row on each write.
  const sidebarProjectGroupingMode = useClientSettings(
    (settings) => settings.sidebarProjectGroupingMode,
  );
  const sidebarProjectGroupingOverrides = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides,
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const m = useMessages();
  const labels = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  return buildSidebarProjectSnapshots(
    {
      projects,
      // JOCA: one «No project» for every machine, as in the sidebar and on the phone.
      groupScratchProjects: true,
      settings: { sidebarProjectGroupingMode, sidebarProjectGroupingOverrides },
      primaryEnvironmentId,
      resolveEnvironmentLabel: (id) => labels.get(id) ?? null,
    },
    m,
  ).sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** JOCA: the unified «No project» group a one-machine scratch key belongs to, if any. */
export function useUnifiedScratchGroup(
  groups: ReadonlyArray<SidebarProjectSnapshot>,
  projectKey: string,
): SidebarProjectSnapshot | undefined {
  const projects = useProjects();
  const sidebarProjectGroupingMode = useClientSettings(
    (settings) => settings.sidebarProjectGroupingMode,
  );
  const sidebarProjectGroupingOverrides = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides,
  );
  return findUnifiedScratchGroup({
    groups,
    projectKey,
    projects,
    settings: { sidebarProjectGroupingMode, sidebarProjectGroupingOverrides },
  });
}
