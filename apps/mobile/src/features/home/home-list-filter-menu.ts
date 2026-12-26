import { orderPinnedEnvironmentsFirst } from "@t3tools/client-runtime/state/presentation";
import type { EnvironmentId, EnvironmentMachineKind } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { mSource, msg } from "gt-react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { MessageResolver } from "../../i18n/messages";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
// JOCA: ordenacao-sidebar
import type { HomeProjectSortOrder, HomeThreadSortOrder } from "./homeThreadList";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly icon: (typeof ENVIRONMENT_MACHINE_SYMBOLS)[EnvironmentMachineKind];
}

export function homeListFilterEnvironments(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>,
) {
  return orderPinnedEnvironmentsFirst(
    Arr.sort(
      environments
        .filter((environment) => environment.isEnabled)
        .map((environment) => ({
          environmentId: environment.environmentId,
          label: environment.environmentLabel,
          icon: ENVIRONMENT_MACHINE_SYMBOLS[
            machineByEnvironmentId.get(environment.environmentId) ?? "server"
          ],
          connectionState: environment.connectionState,
          isPinned: environment.isPinned,
        })),
      Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
    ),
    (environment) => environment.isPinned,
  );
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
}

export function buildHomeListFilterMenuItems(
  props: {
    readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly selectedEnvironmentId: EnvironmentId | null;
    readonly selectedProjectKey: string | null;
    readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
    readonly onProjectChange: (projectKey: string | null) => void;
    readonly onSelectThreads?: () => void;
  },
  resolve: MessageResolver = mSource,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    ...(props.onSelectThreads
      ? [
          {
            id: "select-threads",
            title: resolve(msg("Select threads")),
            icon: "checkmark.circle",
            onPress: props.onSelectThreads,
          },
        ]
      : []),
    {
      id: "environment",
      title: resolve(msg({ context: "filter menu heading" })`Environment`),
      items: [
        {
          id: "all-environments",
          title: resolve(msg("All environments")),
          selected: props.selectedEnvironmentId === null,
          onPress: () => props.onEnvironmentChange(null),
        },
        ...props.environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          icon: environment.icon,
          selected: props.selectedEnvironmentId === environment.environmentId,
          onPress: () => props.onEnvironmentChange(environment.environmentId),
        })),
      ],
    },
  ];

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: resolve(msg({ context: "filter menu heading" })`Project`),
      items: [
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          selected: props.selectedProjectKey === null,
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          id: `project:${project.key}`,
          title: project.label,
          selected: props.selectedProjectKey === project.key,
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  return items;
}

// JOCA: ordenacao-sidebar — the desktop's sort menu (apps/web/src/joca/sidebar/SortMenu.tsx), same
// orders and words, in the owner's order: alphabetical, most recent, working, manual, created.
const SORT_ORDERS = [
  { value: "alphabetical", label: msg`Alphabetical` },
  { value: "updated_at", label: msg`Most recent` },
  { value: "working", label: msg`Working first` },
  { value: "manual", label: msg`Manual` },
  { value: "created_at", label: msg`Date created` },
] as const;

export function buildHomeListSortMenuItems(
  props: {
    readonly projectSortOrder: HomeProjectSortOrder;
    readonly threadSortOrder: HomeThreadSortOrder;
    readonly onProjectSortOrderChange: (order: HomeProjectSortOrder) => void;
    readonly onThreadSortOrderChange: (order: HomeThreadSortOrder) => void;
  },
  resolve: MessageResolver = mSource,
): AppBarMenuItem[] {
  return [
    {
      id: "sort-projects",
      title: resolve(msg`Sort projects`),
      items: SORT_ORDERS.map((order) => ({
        id: `sort-projects:${order.value}`,
        title: resolve(order.label),
        selected: props.projectSortOrder === order.value,
        onPress: () => props.onProjectSortOrderChange(order.value),
      })),
    },
    {
      id: "sort-threads",
      title: resolve(msg`Sort threads`),
      items: SORT_ORDERS.map((order) => ({
        id: `sort-threads:${order.value}`,
        title: resolve(order.label),
        selected: props.threadSortOrder === order.value,
        onPress: () => props.onThreadSortOrderChange(order.value),
      })),
    },
  ];
}
