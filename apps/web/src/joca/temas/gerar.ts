// Joca Studio — U8: pede ao servidor um tema a partir de uma frase (RPC `joca.generateTheme`).
import {
  type JocaThemeGenerateInput,
  type JocaThemeGenerateResult,
  WS_METHODS,
} from "@t3tools/contracts";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { formatEnvironmentQueryError } from "../../state/query";
import { getMessages, msg } from "gt-react";

const generateThemeCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:generate-theme",
  tag: WS_METHODS.jocaGenerateTheme,
});

// The server gives up after 90 s (`JocaThemeGeneration.ts`); this covers a request lost on the way.
const CLIENT_TIMEOUT_MS = 100_000;

export type JocaThemeGeneration =
  | { readonly _tag: "Success"; readonly result: JocaThemeGenerateResult }
  | { readonly _tag: "Failure"; readonly error: string };

export async function generateJocaTheme(
  input: JocaThemeGenerateInput,
): Promise<JocaThemeGeneration> {
  const m = await getMessages();
  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  if (environmentId === null) {
    return {
      _tag: "Failure",
      error: m(msg("No server is connected, so no model can create a theme.")),
    };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), CLIENT_TIMEOUT_MS);
  });
  try {
    const outcome = await Promise.race([
      runAtomCommand(
        appAtomRegistry,
        generateThemeCommand,
        { environmentId, input },
        { reportFailure: false },
      ),
      timedOut,
    ]);
    if (outcome === "timeout") {
      return { _tag: "Failure", error: m(msg("The model took too long to answer. Try again.")) };
    }
    return outcome._tag === "Success"
      ? { _tag: "Success", result: outcome.value }
      : { _tag: "Failure", error: formatEnvironmentQueryError(outcome.cause, m) };
  } finally {
    clearTimeout(timer);
  }
}
