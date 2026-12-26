import { createBotsElsewhereAtom } from "@t3tools/client-runtime/state/joca-bots";
import { deletionTakes } from "@t3tools/client-runtime/state/joca-bots-notices";
import { executeAtomQuery, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentThreadShell,
  presentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { M } from "gt-react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { orchestrationEnvironment } from "../../state/orchestration";
import { environmentPresentations } from "../../state/presentation";
import { vcsEnvironment } from "../../state/vcs";

const botsElsewhere = createBotsElsewhereAtom(connectionAtomRuntime);

/** What deleting these chats takes with them, a line for each. */
export const oQueApagarLeva = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
  shells: ReadonlyArray<EnvironmentThreadShell>,
  m: M,
) =>
  deletionTakes(
    {
      refs: threads.map(({ environmentId, id }) => ({ environmentId, threadId: id })),
      shells,
      readArchive: async (environmentId) => {
        const arquivo = await executeAtomQuery(
          appAtomRegistry,
          orchestrationEnvironment.archivedShellSnapshot({ environmentId, input: {} }),
          { label: "archived threads", reportFailure: false, refresh: true },
        );
        return arquivo._tag === "Success"
          ? arquivo.value.threads.map((shell) => presentThreadShell(environmentId, shell))
          : null;
      },
      readElsewhere: async (environmentId, threadIds) => {
        const resposta = await executeAtomQuery(
          appAtomRegistry,
          botsElsewhere({ environmentId, input: { threadIds } }),
          { label: "bots elsewhere", reportFailure: false, refresh: true },
        );
        return resposta._tag === "Success" ? resposta.value : null;
      },
      isOffline: (environmentId) =>
        appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) !==
        "connected",
      hasUnsavedWork: async ({ environmentId, cwd }) => {
        const status = await runAtomCommand(
          appAtomRegistry,
          vcsEnvironment.refreshStatus,
          { environmentId, input: { cwd, localOnly: true } },
          { reportFailure: false },
        );
        return status._tag === "Success" && "hasWorkingTreeChanges" in status.value
          ? status.value.hasWorkingTreeChanges
          : null;
      },
    },
    m,
  );
