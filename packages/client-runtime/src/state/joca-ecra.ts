/** Shared client commands and selection/moment events for screen recording and live screen sharing. */
import {
  type JocaScreenMomentEvent,
  type JocaScreenSelection,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

export const createJocaScreenCommands = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) => ({
  prepare: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-prepare",
    tag: WS_METHODS.jocaScreenPrepare,
  }),
  get: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-get",
    tag: WS_METHODS.jocaScreenGet,
  }),
  list: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-list",
    tag: WS_METHODS.jocaScreenList,
  }),
  delete: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-delete",
    tag: WS_METHODS.jocaScreenDelete,
  }),
  status: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-status",
    tag: WS_METHODS.jocaScreenStatus,
  }),
  transcribe: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-transcribe",
    tag: WS_METHODS.jocaScreenTranscribe,
  }),
  cancel: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-cancel",
    tag: WS_METHODS.jocaScreenCancel,
  }),
  videoTool: createEnvironmentRpcCommand(runtime, {
    label: "environment-data:joca:screen-video-tool",
    tag: WS_METHODS.jocaScreenVideoTool,
  }),
});

type SelectionListener = (selection: JocaScreenSelection | null) => void;
type MomentListener = (moment: JocaScreenMomentEvent) => void;

const selectionListeners = new Set<SelectionListener>();
const momentListeners = new Set<MomentListener>();
let currentSelection: JocaScreenSelection | null = null;

/** Publishes `joca.screen.selectionChanged` so Recording, Live and Control share one capture source. */
export function publishJocaScreenSelection(selection: JocaScreenSelection | null): void {
  currentSelection = selection;
  for (const listener of selectionListeners) listener(selection);
}

export function getJocaScreenSelection(): JocaScreenSelection | null {
  return currentSelection;
}

export function subscribeJocaScreenSelection(listener: SelectionListener): () => void {
  selectionListeners.add(listener);
  return () => selectionListeners.delete(listener);
}

/** Publishes `joca.screen.moment` with normalized coordinates (0..1) relative to the shared region. */
export function publishJocaScreenMoment(moment: JocaScreenMomentEvent): void {
  for (const listener of momentListeners) listener(moment);
}

export function subscribeJocaScreenMoment(listener: MomentListener): () => void {
  momentListeners.add(listener);
  return () => momentListeners.delete(listener);
}
