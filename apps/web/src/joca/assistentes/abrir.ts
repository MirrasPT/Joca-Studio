import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { projetoDoJoca } from "@t3tools/client-runtime/state/joca-casa";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type AssistantId,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { getMessages, msg } from "gt-react";

import { useSidebarMobile } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProjects, readThreadShell, waitForThreadShell } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { buildThreadRouteParams } from "../../threadRoutes";
import { correrEm } from "../assistente/avisos/rpc";
import { ambienteDoJocaAtom, refrescarCasaDoJoca } from "../assistente/casa";
import { escolherSeparador, lerUltimoAssistente } from "../sidebar/barStore";
import { ePastaDeAssistente } from "../sidebar/foraDosChats";
import { aChegar } from "./AvisoDaMaquina";
import { listaDosAssistentesAtom, mostrarJanelaDeCriar } from "./dados";
import { type ListaDosAssistentes, ultimoUsado } from "./lista";
import { textoDoEcra } from "~/joca/i18n/texto";

const garantirChat = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:assistant-chat-ensure",
  tag: WS_METHODS.jocaMainChatEnsure,
});

const PRAZO_DO_CHAT_MS = 20_000;
const PRAZO_DA_LISTA_MS = 10_000;

type Navegar = ReturnType<typeof useNavigate>;

/** Opens an assistant's permanent chat on the machine it lives on, and says why when it can't. */
export async function abrirAssistente(
  navigate: Navegar,
  input: {
    readonly environmentId: EnvironmentId;
    readonly assistantId: AssistantId;
    readonly name: string;
    readonly mainThreadId: ThreadId | null;
  },
): Promise<void> {
  const abrir = (threadId: ThreadId) => {
    escolherSeparador("assistentes");
    return navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(input.environmentId, threadId)),
    });
  };
  if (
    input.mainThreadId !== null &&
    readThreadShell(scopeThreadRef(input.environmentId, input.mainThreadId)) !== null
  ) {
    await abrir(input.mainThreadId);
    return;
  }
  const resultado = await correrEm(
    input.environmentId,
    garantirChat,
    { assistantId: input.assistantId },
    PRAZO_DO_CHAT_MS,
  );
  if (resultado._tag === "Failure") {
    const m = await getMessages();
    toastManager.add({
      type: "error",
      title: m(msg`Couldn't open ${{ name: input.name }}`),
      description: textoDoEcra(resultado.error),
    });
    return;
  }
  const { threadId } = resultado.value;
  await waitForThreadShell(scopeThreadRef(input.environmentId, threadId), PRAZO_DA_LISTA_MS);
  await abrir(threadId);
}

export function useAbrirAssistente() {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return (input: Parameters<typeof abrirAssistente>[1]): Promise<void> => {
    if (isMobile) setOpenMobile(false);
    return abrirAssistente(navigate, input);
  };
}

/** The one case where the older way is right: the chosen home is an older machine with its JOCA. */
function aCasaJaTemOJocaDeAntes({ maquinas }: ListaDosAssistentes): boolean {
  const environmentId = appAtomRegistry.get(ambienteDoJocaAtom);
  const casa = maquinas.find((maquina) => maquina.environmentId === environmentId);
  if (environmentId === null || casa?.aviso !== "old-version") return false;
  const root = appAtomRegistry
    .get(environmentServerConfigsAtom)
    .get(environmentId)?.jocaWorkspaceRoot;
  return projetoDoJoca(readProjects(), environmentId, root) !== null;
}

/**
 * The shortcut: the assistant used last, or the window that creates one. It never creates anything
 * by itself.
 */
export async function abrirUltimoAssistente(input: {
  readonly navigate: Navegar;
  /** For a home whose version only knows its one assistant. */
  readonly abrirNaVersaoAnterior: () => Promise<void>;
}): Promise<void> {
  await waitForAtomValue({
    registry: appAtomRegistry,
    atom: listaDosAssistentesAtom,
    predicate: ({ assistentes, maquinas, porDescobrir }) =>
      assistentes.length > 0 || (!porDescobrir && !maquinas.some(({ aviso }) => aChegar(aviso))),
    timeoutMs: PRAZO_DA_LISTA_MS,
  });
  const lista = appAtomRegistry.get(listaDosAssistentesAtom);
  const item = ultimoUsado(lista.assistentes, lerUltimoAssistente());
  if (item !== null) {
    const { assistente, environmentId } = item;
    await abrirAssistente(input.navigate, {
      environmentId,
      assistantId: assistente.id,
      name: assistente.name,
      mainThreadId: assistente.mainThreadId,
    });
    return;
  }
  // All still being made or deleted: their page says so.
  if (lista.assistentes.length > 0) {
    await input.navigate({ to: "/settings/assistants" });
    return;
  }
  await refrescarCasaDoJoca();
  if (aCasaJaTemOJocaDeAntes(lista)) await input.abrirNaVersaoAnterior();
  else mostrarJanelaDeCriar(true);
}

/** Not `machine`, which narrows the settings, nor `environmentId`, which names a routine's. */
export const MAQUINA_NO_ENDERECO = "assistantMachine";

interface Pagina {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}

const enderecoDaPagina = (alvo: Pagina | undefined) =>
  alvo === undefined
    ? "/settings/assistants"
    : `/settings/assistants?${new URLSearchParams({
        assistantId: alvo.assistantId,
        [MAQUINA_NO_ENDERECO]: alvo.environmentId,
      }).toString()}`;

/**
 * «Project settings» of an assistant's folder is the assistant's page: the folder has no project
 * settings. False for every other project, which the caller opens as usual.
 */
export function abrirDefinicoesDoAssistente(
  history: { readonly push: (href: string) => void },
  environmentId: EnvironmentId,
  projectId: ProjectId,
): boolean {
  if (!ePastaDeAssistente(environmentId, projectId)) return false;
  // A deleted one keeps its folder and has no page: then the list.
  const item = appAtomRegistry
    .get(listaDosAssistentesAtom)
    .assistentes.find(
      (outro) => outro.environmentId === environmentId && outro.assistente.projectId === projectId,
    );
  history.push(enderecoDaPagina(item && { environmentId, assistantId: item.assistente.id }));
  return true;
}

/** The assistants' page in Settings: the list, or one of them. */
export function useAbrirPaginaDosAssistentes() {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return (alvo?: Pagina) => {
    if (isMobile) setOpenMobile(false);
    router.history.push(enderecoDaPagina(alvo));
  };
}
