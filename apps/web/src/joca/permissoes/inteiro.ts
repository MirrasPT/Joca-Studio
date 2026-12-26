import {
  createJocaRequestReadAtoms,
  readingOf,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type { EnvironmentId, JocaRequestHidden } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";

const readRequest = createJocaRequestReadAtoms(connectionAtomRuntime);

/** What a card may draw of a request, and `show` for what it hides. */
export function useWholeRequest(
  environmentId: EnvironmentId | undefined,
  card: {
    readonly requestId: string | null;
    readonly text: string;
    readonly hidden: JocaRequestHidden | undefined;
  },
) {
  // Which request was asked for: a notice that moves on to another one hides that one again.
  const [asked, setAsked] = useState<string | null>(null);
  const wanted = card.hidden === "cut" || (asked !== null && asked === card.requestId);
  const whole = useEnvironmentQuery(
    environmentId === undefined || card.requestId === null || card.hidden === undefined || !wanted
      ? null
      : readRequest({ environmentId, input: { requestId: card.requestId } }),
    useMessages(),
  );
  return {
    ...readingOf(card, wanted, whole.data),
    error: whole.error,
    busy: whole.isPending,
    show: () => setAsked(card.requestId),
    /** A proof lost with a restart: asked for again. */
    again: whole.refresh,
  };
}
