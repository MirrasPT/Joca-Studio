import { orderPinnedEnvironmentsFirst } from "@t3tools/client-runtime/state/presentation";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";
import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useMemo, useRef, useState } from "react";

import { useEnvironments } from "../../state/environments";
import { useArchivedThreadListActions } from "../home/useThreadListActions";
import {
  ArchivedThreadsScreen,
  type ArchivedThreadsHeaderEnvironment,
} from "./ArchivedThreadsScreen";
// JOCA: ARQ (ArchivedThreadGroup)
import {
  buildArchivedThreadGroups,
  type ArchivedThreadGroup,
  type ArchivedThreadSortOrder,
} from "./archivedThreadList";
// JOCA: ARQ
import { useArquivoProjeto } from "../../joca/arquivo/useArquivoProjeto";
// JOCA: MULTI-PC
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { useServerConfigs } from "../../state/entities";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import {
  refreshArchivedThreadsForEnvironment,
  useArchivedThreadSnapshots,
} from "./useArchivedThreadSnapshots";

export function ArchivedThreadsRouteScreen() {
  const { environments: allEnvironments } = useEnvironments();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);
  const [sortOrder, setSortOrder] = useState<ArchivedThreadSortOrder>("newest");
  const environments = useMemo<ReadonlyArray<ArchivedThreadsHeaderEnvironment>>(
    () =>
      orderPinnedEnvironmentsFirst(
        Arr.sort(
          allEnvironments
            .filter(
              (environment) =>
                environment.entry.enabled && environment.connection.phase === "connected",
            )
            .map((environment) => ({
              environmentId: environment.environmentId,
              label: environment.label,
              isPinned: environment.pinned,
            })),
          Order.mapInput(Order.String, (environment: ArchivedThreadsHeaderEnvironment) =>
            environment.label.toLocaleLowerCase(),
          ),
        ),
        (environment) => environment.isPinned,
      ),
    [allEnvironments],
  );
  const activeSelectedEnvironmentId = environments.some(
    (environment) => environment.environmentId === selectedEnvironmentId,
  )
    ? selectedEnvironmentId
    : null;
  const environmentIds = useMemo(
    () => environments.map((environment) => environment.environmentId),
    [environments],
  );
  const environmentLabels = useMemo(
    () =>
      Object.fromEntries(
        environments.map((environment) => [environment.environmentId, environment.label]),
      ),
    [environments],
  );
  const { error, isLoading, refresh, snapshots } = useArchivedThreadSnapshots(environmentIds);
  // JOCA: MULTI-PC
  const { sidebarProjectGroupingMode } = useMobileProjectGroupingSettings();
  // JOCA: MULTI-PC
  const serverConfigs = useServerConfigs();
  const groups = useMemo(
    () =>
      buildArchivedThreadGroups({
        snapshots,
        environmentLabels,
        environmentId: activeSelectedEnvironmentId,
        searchQuery,
        sortOrder,
        // JOCA: MULTI-PC
        projectGroupingSettings: {
          sidebarProjectGroupingMode,
          sidebarProjectGroupingOverrides: {},
        },
        isScratchProject: (project) =>
          isScratchProject(project, serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot),
      }),
    [
      activeSelectedEnvironmentId,
      environmentLabels,
      searchQuery,
      serverConfigs,
      sidebarProjectGroupingMode,
      snapshots,
      sortOrder,
    ],
  );
  const refreshChangedEnvironment = (thread: { readonly environmentId: EnvironmentId }) => {
    refreshArchivedThreadsForEnvironment(thread.environmentId);
  };
  const { unarchiveThread, confirmDeleteThread } =
    useArchivedThreadListActions(refreshChangedEnvironment);
  // JOCA: ARQ
  const { desarquivarProjeto } = useArquivoProjeto();
  // JOCA: ARQ
  const pendingProjectKeys = useRef(new Set<string>());
  // JOCA: ARQ — unarchiving a project restores only the project; archived chats stay in the archive.
  const unarchiveProject = (group: ArchivedThreadGroup) => {
    if (pendingProjectKeys.current.has(group.key)) return;
    pendingProjectKeys.current.add(group.key);
    // JOCA: MULTI-PC — every machine's copy of the project that is archived.
    void desarquivarProjeto(group.members.filter((member) => member.archivedAt != null)).finally(
      () => pendingProjectKeys.current.delete(group.key),
    );
  };

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  return (
    <ArchivedThreadsScreen
      environments={environments}
      error={error}
      groups={groups}
      isLoading={isLoading}
      onDeleteThread={confirmDeleteThread}
      onEnvironmentChange={setSelectedEnvironmentId}
      onRefresh={refresh}
      onSearchQueryChange={setSearchQuery}
      onSortOrderChange={setSortOrder}
      onUnarchiveThread={unarchiveThread}
      // JOCA: ARQ
      onUnarchiveProject={unarchiveProject}
      searchQuery={searchQuery}
      selectedEnvironmentId={activeSelectedEnvironmentId}
      sortOrder={sortOrder}
    />
  );
}
