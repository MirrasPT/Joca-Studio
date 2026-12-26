// Joca Studio — ASSIST: abre o chat do JOCA na janela principal. O `ensure` vai sempre (pasta e auto-settle).
// LIMPO: sem chat, o servidor cria-o (`joca.mainChatEnsure`) e o JOCA apresenta-se; se falhar, rascunho.
// MOVEL-JOCA: abre-se na casa (a máquina do cofre), relida antes; sem ligação a ela diz-se e nada abre.
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { respondeuOJoca } from "@t3tools/client-runtime/state/joca-casa";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { WS_METHODS } from "@t3tools/contracts";
import type { useNavigate } from "@tanstack/react-router";
import { getMessages, msg } from "gt-react";

import { toastManager } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import type { NewThreadHandler } from "../../hooks/useHandleNewThread";
import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  readProjects,
  readThreadShells,
  waitForProject,
  // JOCA: LIMPO
  waitForThreadShell,
} from "../../state/entities";
import { formatEnvironmentQueryError } from "../../state/query";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentShell } from "../../state/shell";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  ambienteDoJocaAtom,
  casaDoJocaAtom,
  refrescarCasaDoJoca,
  textoFora,
  textoVarias,
} from "./casa";
import { escolherChatDoJoca, projetoDoJoca } from "./chat";
import { textoDoEcra } from "~/joca/i18n/texto";

const ensureAssistantCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:ensure-assistant",
  tag: WS_METHODS.jocaEnsureAssistant,
});

// JOCA: LIMPO
const mainChatEnsureCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:main-chat-ensure",
  tag: WS_METHODS.jocaMainChatEnsure,
});

// O servidor da casa responde em milissegundos; isto cobre um pedido que se perdeu.
const ENSURE_TIMEOUT_MS = 20_000;
const SHELL_TIMEOUT_MS = 10_000;

function falhou(m: MessageResolver, description: string): void {
  toastManager.add({
    type: "error",
    title: m(msg("Couldn't open the assistant")),
    description: textoDoEcra(description),
  });
}

function comPrazo<T>(pedido: Promise<T>): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ENSURE_TIMEOUT_MS);
  });
  return Promise.race([pedido, timedOut]).finally(() => clearTimeout(timer));
}

export async function abrirChatDoJoca(input: {
  readonly navigate: ReturnType<typeof useNavigate>;
  readonly handleNewThread: NewThreadHandler;
}): Promise<void> {
  await refrescarCasaDoJoca();
  const m = await getMessages();
  const casa = appAtomRegistry.get(casaDoJocaAtom);
  if (casa.tipo === "fora") {
    toastManager.add({
      type: "info",
      title: m(msg("Assistant")),
      description: textoFora(casa.host, m),
    });
    return;
  }
  // JOCA-CHEFE: abre o primeiro (o deste computador, se tem um) e pede para escolher a casa.
  if (casa.tipo === "varias") {
    toastManager.add({ type: "warning", title: m(msg("Assistant")), description: textoVarias(m) });
  }
  const environmentId = appAtomRegistry.get(ambienteDoJocaAtom);
  if (environmentId === null) {
    falhou(m, m(msg("The assistant isn't available on this computer yet.")));
    return;
  }
  const ensure = comPrazo(
    runAtomCommand(
      appAtomRegistry,
      ensureAssistantCommand,
      { environmentId, input: {} },
      { reportFailure: false },
    ),
  );
  const abrir = (chat: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
    input.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(chat.environmentId, chat.id)),
    });

  try {
    const root = appAtomRegistry
      .get(environmentServerConfigsAtom)
      .get(environmentId)?.jocaWorkspaceRoot;
    const conhecido = escolherChatDoJoca(
      readThreadShells(),
      projetoDoJoca(readProjects(), environmentId, root),
    );
    if (conhecido !== null) {
      // O chat já abre; se a casa não se reafirmar, fica no registo em vez de tapar o chat.
      void ensure.then((outcome) => {
        if (outcome === "timeout" || outcome._tag === "Failure") {
          console.error("[joca-assistente] ensure failed", outcome);
        }
      });
      await abrir(conhecido);
      return;
    }

    const outcome = await ensure;
    if (outcome === "timeout") {
      falhou(m, m(msg("The environment request failed.")));
      return;
    }
    if (outcome._tag === "Failure") {
      if (!isAtomCommandInterrupted(outcome))
        falhou(m, formatEnvironmentQueryError(outcome.cause, m));
      return;
    }
    // O `projectId` do servidor, não o caminho: a pasta guardada pode diferir na forma.
    const projectRef = scopeProjectRef(environmentId, outcome.value.projectId);
    await waitForProject(projectRef);
    // Uma janela acabada de abrir pode ainda não ter a lista de chats: vazia, não prova que não há.
    const listaPronta = await waitForAtomValue({
      registry: appAtomRegistry,
      atom: environmentShell.statusAtom(environmentId),
      predicate: (status) => status === "live",
      timeoutMs: SHELL_TIMEOUT_MS,
    });
    if (!listaPronta) {
      falhou(m, m(msg("The environment request failed.")));
      return;
    }
    if (!respondeuOJoca(root, outcome.value)) {
      await input.handleNewThread(projectRef);
      return;
    }
    const chat = escolherChatDoJoca(readThreadShells(), {
      environmentId,
      id: outcome.value.projectId,
    });
    if (chat !== null) {
      await abrir(chat);
      return;
    }
    // JOCA: LIMPO — o chat nasce no servidor, para o JOCA poder falar primeiro.
    const criado = await comPrazo(
      runAtomCommand(
        appAtomRegistry,
        mainChatEnsureCommand,
        { environmentId, input: {} },
        { reportFailure: false },
      ),
    );
    if (criado !== "timeout" && criado._tag === "Success") {
      await waitForThreadShell(
        scopeThreadRef(environmentId, criado.value.threadId),
        SHELL_TIMEOUT_MS,
      );
      await abrir({ environmentId, id: criado.value.threadId });
      return;
    }
    console.error("[joca-assistente] main chat ensure failed", criado);
    await input.handleNewThread(projectRef);
  } catch (error) {
    falhou(m, error instanceof Error ? error.message : m(msg("An error occurred.")));
  }
}
