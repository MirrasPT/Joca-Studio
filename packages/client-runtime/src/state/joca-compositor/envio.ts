import type { OrchestrationMessageContext } from "@t3tools/contracts";
import type { JocaPrepareSend, JocaRequestMark } from "./tipos.ts";

/**
 * Runs the areas in order, each on the text the one before it returned. An area that fails tells the
 * user itself; the message then goes out with the text it was given.
 */
export function jocaPrepareSend(
  areas: ReadonlyArray<JocaPrepareSend | undefined>,
  onError: (error: unknown) => void,
): JocaPrepareSend | null {
  const steps = areas.filter((step) => step !== undefined);
  if (steps.length === 0) return null;
  return (send) => {
    let prompt = send.prompt;
    let request: JocaRequestMark | undefined;
    for (const step of steps) {
      try {
        const prepared = step({ ...send, prompt });
        if (prepared === null) return null;
        prompt = prepared.prompt;
        request ??= prepared.request;
      } catch (error) {
        onError(error);
      }
    }
    return { prompt, request };
  };
}

/** The mark travels with the message's context, which every way of sending already carries. */
export const withJocaRequest = (
  context: OrchestrationMessageContext | undefined,
  request: JocaRequestMark | undefined,
): OrchestrationMessageContext | undefined => {
  if (request) return { ...(context ?? { version: 1, records: [] }), jocaRequest: request };
  // An earlier message's mark may come back with its context, and this one is not waiting.
  if (!context?.jocaRequest) return context;
  const { jocaRequest: _, ...rest } = context;
  return rest.records.length > 0 || rest.guest ? rest : undefined;
};
