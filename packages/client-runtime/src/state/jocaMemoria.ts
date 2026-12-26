/** What the memory screens share on web and mobile. Texts are translated in `../joca/textos/memoria.ts`. */
import {
  type EnvironmentId,
  type JocaMemoryScope,
  JocaMemorySyncCopy,
  type JocaMemoryVersion,
  type ModelSelection,
  type ServerProvider,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { createEnvironmentCatalogAtoms } from "./connections.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** Who reads the conversation in a review: the model the app writes its short texts with. */
export const reviewModelLabel = (
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "displayName">>,
  { instanceId, model }: Pick<ModelSelection, "instanceId" | "model">,
): string =>
  `${providers.find((provider) => provider.instanceId === instanceId)?.displayName ?? instanceId} · ${model}`;

export function createJocaMemoryCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    read: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-read",
      tag: WS_METHODS.jocaMemoryRead,
    }),
    apply: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-apply",
      tag: WS_METHODS.jocaMemoryApply,
    }),
    decide: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-decide",
      tag: WS_METHODS.jocaMemoryDecide,
    }),
    undo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-undo",
      tag: WS_METHODS.jocaMemoryUndo,
    }),
    waiting: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-waiting",
      tag: WS_METHODS.jocaMemoryWaiting,
    }),
    history: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-history",
      tag: WS_METHODS.jocaMemoryHistory,
    }),
    restore: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-restore",
      tag: WS_METHODS.jocaMemoryRestore,
    }),
    syncRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-sync-read",
      tag: WS_METHODS.jocaMemorySyncRead,
    }),
    syncWrite: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-sync-write",
      tag: WS_METHODS.jocaMemorySyncWrite,
    }),
    folderRead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-folder-read",
      tag: WS_METHODS.jocaMemoryFolderRead,
    }),
    folderSet: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-folder-set",
      tag: WS_METHODS.jocaMemoryFolderSet,
    }),
    folderSettle: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-folder-settle",
      tag: WS_METHODS.jocaMemoryFolderSettle,
    }),
    dropLeft: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-drop-left",
      tag: WS_METHODS.jocaMemoryDropLeft,
    }),
    deleteVersion: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-version-delete",
      tag: WS_METHODS.jocaMemoryVersionDelete,
    }),
    notSecret: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:memory-not-secret",
      tag: WS_METHODS.jocaMemoryNotSecret,
    }),
  };
}

/** How often the machines compare memories while the app is open. */
export const JOCA_MEMORY_SYNC_EVERY_MS = 5 * 60_000;

/** What the app keeps between one contact and the next. */
export const JocaMemoryCopies = Schema.Record(Schema.String, JocaMemorySyncCopy);

/** The machines connected now, as one text so that it only changes when they do. */
export const createConnectedMachinesAtom = (
  catalog: Pick<ReturnType<typeof createEnvironmentCatalogAtoms>, "catalogValueAtom" | "stateAtom">,
) =>
  Atom.make((get) =>
    [...get(catalog.catalogValueAtom).entries.keys()]
      .filter((environmentId) =>
        Option.exists(
          AsyncResult.value(get(catalog.stateAtom(environmentId))),
          ({ phase }) => phase === "connected",
        ),
      )
      .sort()
      .join("\n"),
  ).pipe(Atom.withLabel("joca:connected-machines"));

export const connectedMachines = (joined: string) =>
  joined.split("\n").filter((id) => id !== "") as unknown as ReadonlyArray<EnvironmentId>;

/** One memory as text: the choice on the memory page, and what a link to that page carries. */
export const memoryScopeKey = (scope: JocaMemoryScope): string =>
  scope.type === "global"
    ? "global"
    : scope.type === "project"
      ? `project:${scope.projectId}`
      : `assistant:${scope.assistantId}`;

/** Tells one computer's memory from another's: an assistant that moved has the same id on both. */
export const memoryChoiceKey = (
  environmentId: EnvironmentId,
  scope: JocaMemoryScope,
  shown: EnvironmentId,
) =>
  environmentId === shown ? memoryScopeKey(scope) : `${environmentId}:${memoryScopeKey(scope)}`;

/** What going back brings and takes; one that was `replaced` is a single fact and only comes back. */
export function memoryVersionChanges(
  version: JocaMemoryVersion,
  now: ReadonlyArray<string>,
  replaced = false,
): { readonly brings: ReadonlyArray<string>; readonly takes: ReadonlyArray<string> } {
  return {
    brings: version.entries.filter((entry) => !now.includes(entry)),
    takes: replaced ? [] : now.filter((entry) => !version.entries.includes(entry)),
  };
}
