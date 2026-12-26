import type { ConfirmDialogOptions, ConfirmDialogVariant } from "@t3tools/contracts";

import { useThreadPopoutStore } from "./threadPopoutStore";

export type DialogChoice = "confirm" | "alternative" | "cancel";

/** A second way to go on, between Cancel and Confirm. Closing the dialog any other way cancels. */
export type ChoiceDialogOptions = ConfirmDialogOptions & {
  readonly confirmLabel: string;
  readonly alternativeLabel: string;
};

type Confirmation = {
  readonly message: string;
  readonly variant: ConfirmDialogVariant;
  readonly initialFocus: ConfirmDialogOptions["initialFocus"];
  readonly labels?: Pick<ChoiceDialogOptions, "confirmLabel" | "alternativeLabel"> | undefined;
};

type ConfirmDialogState =
  | { readonly status: "idle" }
  | (Confirmation & { readonly status: "confirming" | "closing" });

const idleState: ConfirmDialogState = { status: "idle" };

function createConfirmDialogQueue() {
  let state: ConfirmDialogState = idleState;
  const pending: Array<Confirmation & { resolve: (choice: DialogChoice) => void }> = [];
  const listeners = new Set<() => void>();

  function publish(next: ConfirmDialogState) {
    state = next;
    for (const listener of listeners) listener();
  }

  function showNext() {
    const next = pending[0];
    if (!next) return publish(idleState);
    const { message, variant, initialFocus, labels } = next;
    publish({ status: "confirming", message, variant, initialFocus, labels });
  }

  function reset() {
    listeners.clear();
    for (const confirmation of pending.splice(0)) confirmation.resolve("cancel");
    state = idleState;
  }

  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        if (listeners.delete(listener) && listeners.size === 0) reset();
      };
    },
    request(message: string, options?: ConfirmDialogOptions | ChoiceDialogOptions) {
      if (listeners.size === 0) return undefined;
      return new Promise<DialogChoice>((resolve) => {
        pending.push({
          message,
          variant: options?.variant ?? "default",
          initialFocus: options?.initialFocus,
          labels: options && "alternativeLabel" in options ? options : undefined,
          resolve,
        });
        if (state.status === "idle") showNext();
      });
    },
    // A late click or animation callback must never answer the next question.
    respond(shown: ConfirmDialogState, answer: boolean | "alternative") {
      if (state !== shown || state.status !== "confirming") return;
      pending.shift()?.resolve(answer === "alternative" ? answer : answer ? "confirm" : "cancel");
      publish({ ...state, status: "closing" });
    },
    completeClose(shown: ConfirmDialogState) {
      if (state === shown && state.status === "closing") showNext();
    },
    reset,
  };
}

const mainQueue = createConfirmDialogQueue();
const popoutQueues = new WeakMap<Window, typeof mainQueue>();

/** Each window mounts its own host. Unmounting cancels its active and queued questions. */
export function confirmDialogsFor(view: Window) {
  if (view === globalThis.window) return mainQueue;
  let queue = popoutQueues.get(view);
  if (!queue) {
    queue = createConfirmDialogQueue();
    popoutQueues.set(view, queue);
  }
  return queue;
}

function workingWindow() {
  const { popouts, workingKey } = useThreadPopoutStore.getState();
  return popouts.find((popout) => popout.key === workingKey)?.window ?? globalThis.window;
}

/** Undefined means no themed host is available. */
export function requestConfirmDialog(
  message: string,
  options?: ConfirmDialogOptions,
  view = workingWindow(),
): Promise<boolean> | undefined {
  if (view?.closed) return undefined;
  return confirmDialogsFor(view)
    .request(message, options)
    ?.then((choice) => choice === "confirm");
}

/** Like `requestConfirmDialog`, for a question with two ways to go on. */
export function requestChoiceDialog(
  message: string,
  options: ChoiceDialogOptions,
  view = workingWindow(),
): Promise<DialogChoice> | undefined {
  if (view?.closed) return undefined;
  return confirmDialogsFor(view).request(message, options);
}

export function isConfirmDialogActive(): boolean {
  return confirmDialogsFor(workingWindow()).read().status !== "idle";
}

export const resetConfirmDialogForTests = mainQueue.reset;
