import {
  createInitialExplorerState,
  createJocaFiles,
  type JocaExplorerLocation,
  type JocaExplorerState,
} from "@t3tools/client-runtime/state/joca-ficheiros";
import { create } from "zustand";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export const jocaFilesFor = createJocaFiles(appAtomRegistry, connectionAtomRuntime);

// Each open file has its own panel; opening one must not send the explorer back to the top folder.
const useExplorerStates = create<{ readonly byProject: Record<string, JocaExplorerState> }>(() => ({
  byProject: {},
}));

export function useExplorerState(home: JocaExplorerLocation) {
  const key = `${home.environmentId}|${home.rootRef.kind === "project" ? home.rootRef.cwd : ""}`;
  const stored = useExplorerStates((store) => store.byProject[key]);
  const initial = createInitialExplorerState(home);
  const update = (change: (state: JocaExplorerState) => JocaExplorerState) =>
    useExplorerStates.setState(({ byProject }) => ({
      byProject: { ...byProject, [key]: change(byProject[key] ?? initial) },
    }));
  /** The state now, for code that resumes after the person may have moved elsewhere. */
  const read = () => useExplorerStates.getState().byProject[key] ?? initial;
  return { state: stored ?? initial, update, read };
}
