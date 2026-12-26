// Joca Studio T3 — U5: while the user annotates, the server keeps the annotated tab away from the
// agent and agent tabs open in the background. The server drops a hold 30 s after its last renewal
// (`SessionControl.ts` ANNOTATION_HOLD_TTL_MS), so a closed client never pins a tab.
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { previewEnvironment } from "~/state/preview";

export const ANNOTATION_HOLD_RENEW_MS = 10_000;

export type AnnotationHoldKind = "pick" | "stream" | "file";

interface Hold {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string | null;
  readonly holdId: string;
  readonly kind: AnnotationHoldKind;
  readonly renew: ReturnType<typeof setInterval>;
  count: number;
}

// One hold per thread and tab; layers annotating the same tab share it through `count`.
const holds = new Map<string, Hold>();

function send(hold: Hold, held: boolean): void {
  void runAtomCommand(
    appAtomRegistry,
    previewEnvironment.setAnnotationHold,
    {
      environmentId: hold.threadRef.environmentId,
      input: {
        threadId: hold.threadRef.threadId,
        tabId: hold.tabId,
        held,
        holdId: hold.holdId,
      },
    },
    { label: `preview annotation hold (${hold.kind}, ${held ? "hold" : "release"})` },
  );
}

/** Holds the thread (and `tabId`, when given) until the returned function runs. */
export function beginAnnotationHold(
  threadRef: ScopedThreadRef,
  kind: AnnotationHoldKind,
  tabId: string | null,
): () => void {
  const key = JSON.stringify([scopedThreadKey(threadRef), tabId]);
  let hold = holds.get(key);
  if (hold) {
    hold.count += 1;
  } else {
    const created: Hold = {
      threadRef,
      tabId,
      holdId: randomUUID(),
      kind,
      renew: setInterval(() => send(created, true), ANNOTATION_HOLD_RENEW_MS),
      count: 1,
    };
    hold = created;
    holds.set(key, created);
    send(created, true);
  }
  const owned = hold;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    owned.count -= 1;
    if (owned.count > 0) return;
    clearInterval(owned.renew);
    holds.delete(key);
    send(owned, false);
  };
}

export function isAnnotationHeld(threadRef: ScopedThreadRef): boolean {
  const threadKey = scopedThreadKey(threadRef);
  for (const hold of holds.values()) {
    if (scopedThreadKey(hold.threadRef) === threadKey) return true;
  }
  return false;
}
