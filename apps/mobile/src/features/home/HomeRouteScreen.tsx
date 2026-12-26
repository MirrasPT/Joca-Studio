import { useAtomValue } from "@effect/atom-react";
import { uuidv4 } from "../../lib/uuid";
import { use } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNavigation } from "@react-navigation/native";
import { useMemo, useState } from "react";
import { Platform } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import {
  enterThreadSelection,
  exitThreadSelection,
  IDLE_THREAD_SELECTION,
  type ThreadSelectionState,
} from "@t3tools/client-runtime/state/thread-selection";
import { useRememberThreadSearch } from "./useThreadSearchHistory";

import { useProjects } from "../../state/entities";
import { readNewThreadProject } from "../../state/new-thread-project";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  searchThreadShellsAtom,
  steadyNavigationThreadShellsAtom,
  useThreadListOnScreen,
} from "../../state/threads";
import { useLaunchingThreads, usePendingNewTasks } from "../../state/use-pending-new-tasks";
import { useWorkspaceState } from "../../state/workspace";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import {
  runWhenHomeCovered,
  useAtomValueWhileVisible,
  useHomeRouteVisible,
} from "./home-route-visibility";
import {
  buildHomeProjectScopes,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
} from "./homeThreadList";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useThreadListActions } from "./useThreadListActions";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import {
  buildHomeListFilterMenuItems,
  // JOCA: ordenacao-sidebar
  buildHomeListSortMenuItems,
  homeListFilterEnvironments,
} from "./home-list-filter-menu";
import { useSemProjetosDosAssistentes, useSoChats } from "../../joca/inicio/foraDosChats";
import { mudarGrupoDasRotinas, useGrupoDasRotinas } from "../../joca/inicio/rotinas";
// JOCA: MOVEL-JOCA
import { useVersaoNova } from "../../joca/atualizacoes/aoAbrir";
import { jocaTexto_t } from "../../joca/i18n/texto";
import { contarPorVer } from "../../joca/avisos/logica";
// JOCA: MOVEL-JOCA
import { useAvisosDeTodas } from "../../joca/avisos/rpc";

export function HomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  // The assistants' folders stay out of the project filter, as in HomeScreen.
  const projetosDosChats = useSemProjetosDosAssistentes(projects);
  const grupoDasRotinas = useGrupoDasRotinas();
  // JOCA: MOVEL-JOCA
  const jocaPorVer = contarPorVer(useAvisosDeTodas());
  const jocaVersaoNova = useVersaoNova() !== null;
  // Stop rebuilding the streaming thread list while Thread covers Home.
  const visible = useHomeRouteVisible();
  const threadsTab = useWorkspaceTabsSelector((state) => state.tabs.threads);
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const [androidSearchActive, setAndroidSearchActive] = useState(false);
  const searchQuery =
    Platform.OS === "android" ? primarySidebarSearchQuery : (threadsTab?.query ?? localSearchQuery);
  const searchActive =
    Platform.OS === "android" ? androidSearchActive : threadsTab?.searchMode === "active";
  // From the query, not its setters, which the native search bar and recents bypass. Results
  // read live rows, so the held list is off screen and catches up meanwhile.
  const searching = searchQuery.trim().length > 0;
  useThreadListOnScreen(
    visible && !searching && (!layout.usesSplitView || Boolean(nativePrimaryColumn)),
  );
  const threads = useLaunchingThreads(
    useSoChats(
      useAtomValueWhileVisible(
        searching ? searchThreadShellsAtom : steadyNavigationThreadShellsAtom,
        visible,
      ),
      searching,
    ),
  );
  const { environments: workspaceEnvironments, state: catalogState } = useWorkspaceState();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabControls();
  const [selection, setSelection] = useState<ThreadSelectionState>(IDLE_THREAD_SELECTION);
  const [hasSelectableThreads, setHasSelectableThreads] = useState(false);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  const rememberQuery = useRememberThreadSearch();
  // Split layouts keep the query; only the stacked layout opens the thread over the list.
  // Android's search field keeps its own open state, which a cleared query would leave open.
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  const handleSelectThread = (thread: EnvironmentThreadShell) =>
    selectThreadRoute({ environmentId: String(thread.environmentId), threadId: String(thread.id) });
  const handleNewThreadOnBranch = (thread: EnvironmentThreadShell) => {
    selectThreadRoute({
      draft: {
        requestId: uuidv4(),
        environmentId: String(thread.environmentId),
        projectId: String(thread.projectId),
        branch: thread.branch,
        worktreePath: thread.worktreePath,
      },
    });
  };

  const threadListActions = useThreadListActions();
  const {
    archiveThread,
    confirmDeleteThread,
    settleThread,
    snoozeThread,
    unsnoozeThread,
    pinThread,
    unpinThread,
    setThreadAutoSettle,
    moveThread,
    renameThread,
    regenerateThreadTitle,
    unsettleThread,
  } = threadListActions;
  const pendingTasks = usePendingNewTasks();
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const machines = useAtomValue(
    threadListEnvironmentsAtom,
    (state) => state.machineByEnvironmentId,
  );
  const environments = homeListFilterEnvironments(workspaceEnvironments, machines);
  const availableEnvironmentIds = useMemo(
    () => new Set(environments.map((environment) => environment.environmentId)),
    [environments],
  );
  const {
    options: listOptions,
    setSelectedEnvironmentId,
    setSelectedProjectKey,
    // JOCA: ordenacao-sidebar
    setProjectSortOrder,
    // JOCA: ordenacao-sidebar
    setThreadSortOrder,
  } = useHomeListOptions(availableEnvironmentIds);
  const selectedEnvironmentId = listOptions.selectedEnvironmentId;
  const projectScopes = useMemo(
    () =>
      buildHomeProjectScopes(
        {
          projects: projetosDosChats,
          environmentId: selectedEnvironmentId,
          projectGroupingMode: listOptions.projectGroupingMode,
        },
        m,
      ),
    [listOptions.projectGroupingMode, projetosDosChats, selectedEnvironmentId, m],
  );
  const projectFilterOptions = useMemo(
    () =>
      pickableProjectGroups(
        sortHomeProjectScopes({
          scopes: projectScopes,
          threads,
          pendingTasks: [],
          projectSortOrder: "updated_at",
        }),
      ).map((scope) => ({
        key: scope.key,
        label: scope.title,
      })),
    [projectScopes, threads],
  );
  const selectedProjectKey =
    resolveHomeProjectFilterScope(projectScopes, projects, listOptions)?.key ?? null;
  const selectionResetKey = `${selectedEnvironmentId ?? "all"}:${selectedProjectKey ?? "all"}:${searchQuery.trim()}`;
  const [lastSelectionResetKey, setLastSelectionResetKey] = useState(selectionResetKey);
  const resetSelection = lastSelectionResetKey !== selectionResetKey;
  if (resetSelection) {
    setLastSelectionResetKey(selectionResetKey);
  }
  const effectiveSelection =
    (resetSelection || !visible) && selection.active ? exitThreadSelection() : selection;
  if (effectiveSelection !== selection) {
    setSelection(effectiveSelection);
  }

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={catalogState.hasConnections}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }

  return (
    <>
      <WorkspaceListHeader
        accessibilityLabel={gt`T3 Code, Threads`}
        onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          onActiveChange: setAndroidSearchActive,
          placeholder: gt({ context: "search field placeholder" })`Search`,
          accessibilityLabel: gt`Search threads`,
        }}
        filter={{
          customized: selectedEnvironmentId !== null || selectedProjectKey !== null,
          // JOCA: ARQ (the filter items plus the Archive entry)
          items: [
            ...buildHomeListFilterMenuItems(
              {
                environments,
                projects: projectFilterOptions,
                selectedEnvironmentId,
                selectedProjectKey,
                onEnvironmentChange: setSelectedEnvironmentId,
                onProjectChange: setSelectedProjectKey,
                ...(hasSelectableThreads && !effectiveSelection.active
                  ? { onSelectThreads: () => setSelection(enterThreadSelection()) }
                  : {}),
              },
              m,
            ),
            // JOCA: ordenacao-sidebar
            ...buildHomeListSortMenuItems(
              {
                projectSortOrder: listOptions.projectSortOrder,
                threadSortOrder: listOptions.threadSortOrder,
                onProjectSortOrderChange: setProjectSortOrder,
                onThreadSortOrderChange: setThreadSortOrder,
              },
              m,
            ),
            {
              id: "joca-rotinas",
              title: gt`Show routine chats`,
              selected: grupoDasRotinas !== "hidden",
              onPress: () =>
                mudarGrupoDasRotinas(grupoDasRotinas === "hidden" ? "closed" : "hidden"),
            },
            // JOCA: ARQ
            {
              id: "joca-archive",
              title: gt`Archived items`,
              icon: "archivebox",
              onPress: () => openSettings(navigation, "SettingsArchive"),
            },
            // JOCA: MOVEL-JOCA
            {
              id: "joca-avisos",
              title:
                jocaPorVer > 0
                  ? gt`Notices: ${{ count: jocaPorVer }}`
                  : jocaVersaoNova
                    ? jocaTexto_t("Notices: new version")
                    : gt`Notices`,
              icon: "bell.badge",
              onPress: () => navigation.navigate("JocaAvisos"),
            },
            // JOCA: CONEXOES
            {
              id: "joca-conexoes",
              title: gt`Connections`,
              icon: "link",
              onPress: () => navigation.navigate("JocaConexoes"),
            },
          ],
        }}
      />

      <HomeScreen
        bulkActions={threadListActions}
        catalogState={catalogState}
        environments={environments}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onArchiveThread={archiveThread}
        onDeleteThread={confirmDeleteThread}
        onSettleThread={settleThread}
        onSnoozeThread={snoozeThread}
        onUnsnoozeThread={unsnoozeThread}
        onUnsettleThread={unsettleThread}
        onPinThread={pinThread}
        onUnpinThread={unpinThread}
        onSetThreadAutoSettle={setThreadAutoSettle}
        onMoveThread={moveThread}
        onRenameThread={renameThread}
        onRegenerateThreadTitle={regenerateThreadTitle}
        onEnvironmentChange={setSelectedEnvironmentId}
        onProjectChange={setSelectedProjectKey}
        onOpenSettings={() => selectTab("settings")}
        onOpenThread={selectThreadRoute}
        onSearchQueryChange={setSearchQuery}
        onSelectThread={handleSelectThread}
        onSelectPendingTask={openPendingTask}
        onDeletePendingTask={confirmDeletePendingTask}
        onNewThreadOnBranch={handleNewThreadOnBranch}
        onNewThreadInProject={(folderProject) => {
          const project = readNewThreadProject(folderProject);
          selectThreadRoute({
            draft: {
              requestId: uuidv4(),
              environmentId: String(project.environmentId),
              projectId: String(project.id),
              title: project.title,
            },
          });
        }}
        onSelectionChange={setSelection}
        onHasSelectableThreadsChange={setHasSelectableThreads}
        onStartNewTask={startNewTask}
        pendingTasks={pendingTasks}
        projectGroupingMode={listOptions.projectGroupingMode}
        projects={projects}
        projectSortOrder={listOptions.projectSortOrder}
        searchActive={searchActive}
        // JOCA: ordenacao-sidebar
        threadSortOrder={listOptions.threadSortOrder}
        searchQuery={searchQuery}
        selectedEnvironmentId={selectedEnvironmentId}
        selectedProjectKey={selectedProjectKey}
        selection={effectiveSelection}
        threads={threads}
        visible={visible}
      />
    </>
  );
}
