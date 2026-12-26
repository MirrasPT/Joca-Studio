import {
  type EnvironmentId,
  type JocaFileEntry,
  type JocaFilesAuthorizeRootInput,
  type JocaFilesAuthorizeRootResult,
  type JocaFilesChangeInput,
  type JocaFilesChangeResult,
  type JocaFilesListInput,
  type JocaFilesListResult,
  type JocaFilesRootsInput,
  type JocaFilesRootsResult,
  type JocaFilesThumbnailInput,
  type JocaFilesThumbnailResult,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import type { Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../../connection/registry.ts";
import { EnvironmentRpcUnavailableError, isLostTransportCause } from "../../rpc/client.ts";
import { type AtomCommandResult, createEnvironmentRpcCommand, runAtomCommand } from "../runtime.ts";
import { JocaFilesUnreachableError, isJocaFilesUnreachable } from "./format.ts";
import type { JocaExplorerLocation, JocaExplorerState } from "./explorerState.ts";

/** One machine's files. Every call goes through the permission-aware commands. */
export interface JocaFiles {
  readonly listRoots: (input: JocaFilesRootsInput) => Promise<JocaFilesRootsResult>;
  readonly authorizeRoot: (
    input: JocaFilesAuthorizeRootInput,
  ) => Promise<JocaFilesAuthorizeRootResult>;
  /** Aborting stops the machine's own work too. */
  readonly listDirectory: (
    input: JocaFilesListInput,
    signal?: AbortSignal,
  ) => Promise<JocaFilesListResult>;
  readonly change: (input: JocaFilesChangeInput) => Promise<JocaFilesChangeResult>;
  readonly getThumbnail: (
    input: JocaFilesThumbnailInput,
    signal?: AbortSignal,
  ) => Promise<JocaFilesThumbnailResult>;
}

const isUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** A machine on an earlier version answers an unknown request with a defect, not an error. */
export function jocaFilesFailure(cause: Cause.Cause<unknown>): unknown {
  const failure = Cause.squash(cause);
  if (isLostTransportCause(cause) || isUnavailable(failure)) {
    return new JocaFilesUnreachableError({ reason: "disconnected", cause: failure });
  }
  const text = failure instanceof Error ? failure.message : String(failure);
  return text.includes("Unknown request tag")
    ? new JocaFilesUnreachableError({ reason: "outdated", cause: failure })
    : failure;
}

/** Returns the same object for a machine every time, so effects can depend on it. */
export function createJocaFiles<R, ER>(
  registry: AtomRegistry.AtomRegistry,
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, ER>,
): (environmentId: EnvironmentId) => JocaFiles {
  const roots = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:files-roots",
    tag: WS_METHODS.jocaFilesRoots,
  });
  const authorizeRoot = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:files-authorize-root",
    tag: WS_METHODS.jocaFilesAuthorizeRoot,
  });
  const list = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:files-list",
    tag: WS_METHODS.jocaFilesList,
  });
  const change = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:files-change",
    tag: WS_METHODS.jocaFilesChange,
  });
  const thumbnail = createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:files-thumbnail",
    tag: WS_METHODS.jocaFilesThumbnail,
  });
  const quiet = { reportFailure: false, reportDefect: false } as const;
  const settle = async <A, E>(pending: Promise<AtomCommandResult<A, E>>): Promise<A> => {
    const result = await pending;
    if (result._tag === "Success") return result.value;
    throw jocaFilesFailure(result.cause);
  };

  const byEnvironment = new Map<EnvironmentId, JocaFiles>();
  return (environmentId) => {
    let files = byEnvironment.get(environmentId);
    if (files === undefined) {
      files = {
        listRoots: (input) =>
          settle(runAtomCommand(registry, roots, { environmentId, input }, quiet)),
        authorizeRoot: (input) =>
          settle(runAtomCommand(registry, authorizeRoot, { environmentId, input }, quiet)),
        listDirectory: (input, signal) =>
          settle(runAtomCommand(registry, list, { environmentId, input }, { ...quiet, signal })),
        change: (input) =>
          settle(runAtomCommand(registry, change, { environmentId, input }, quiet)),
        getThumbnail: (input, signal) =>
          settle(
            runAtomCommand(registry, thumbnail, { environmentId, input }, { ...quiet, signal }),
          ),
      };
      byEnvironment.set(environmentId, files);
    }
    return files;
  };
}

const PAGE_SIZE = 200;

export interface JocaFolderRequest extends Pick<
  JocaExplorerState,
  "sortBy" | "sortDir" | "filter" | "includeHidden"
> {
  readonly location: JocaExplorerLocation;
  /** Changes when the same folder must be read again. */
  readonly revision: string;
}

export interface JocaFolderPage {
  readonly request: JocaFolderRequest;
  readonly listing: JocaFilesListResult;
  readonly entries: ReadonlyArray<JocaFileEntry>;
}

/** Reads the folder, or its next page after `previous`. */
export async function readJocaFolder(
  files: JocaFiles,
  request: JocaFolderRequest,
  previous?: JocaFolderPage,
  signal?: AbortSignal,
): Promise<JocaFolderPage> {
  const { location, filter, includeHidden } = request;
  // The first page fell back to names, so the next ones continue in that order.
  const fallback = previous?.listing.sortedBy;
  const found = await files.listDirectory(
    {
      rootRef: location.rootRef,
      path: location.path,
      offset: previous?.entries.length ?? 0,
      limit: PAGE_SIZE,
      sortBy: fallback ?? request.sortBy,
      sortDir: fallback === undefined ? request.sortDir : "asc",
      filter,
      includeHidden,
    },
    signal,
  );
  const listing = fallback === undefined ? found : { ...found, sortedBy: fallback };
  // A file created between two pages shifts the next one.
  const seen = new Set(previous?.entries.map((entry) => entry.path));
  return {
    request,
    listing,
    entries: [
      ...(previous?.entries ?? []),
      ...listing.entries.filter((entry) => !seen.has(entry.path)),
    ],
  };
}

/**
 * One change at a time: each finished item stays done, and the first failure is reported. When the
 * machine cannot be reached the rest is not tried; `pending` counts it, with the unanswered one.
 */
export async function runJocaFileChanges(
  files: JocaFiles,
  changes: ReadonlyArray<JocaFilesChangeInput>,
): Promise<{ readonly done: number; readonly failure: unknown; readonly pending: number }> {
  let done = 0;
  let failure: unknown;
  for (const [index, change] of changes.entries()) {
    try {
      await files.change(change);
      done += 1;
    } catch (cause) {
      if (isJocaFilesUnreachable(cause)) {
        return { done, failure: cause, pending: changes.length - index };
      }
      failure ??= cause;
    }
  }
  return { done, failure, pending: 0 };
}
