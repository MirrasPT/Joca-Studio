// Joca Studio — BARRA-CHATS: mudar a ordem manual de um chat dentro da sua pasta do Início («Mover
// para cima/baixo» no menu do chat e a folha «Ordenar chats de …»). Grava a ordem do T3
// (`thread.active.reorder`, `activeOrderKey`), igual em todos os aparelhos; o plano é o de
// `jocaPlanoNaPasta` (client-runtime), sobre os chats normais da pasta pela ordem do Início.

import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  jocaAttentionRank,
  jocaChaveDoChat,
  jocaFolders,
  jocaPlanoNaPasta,
  type JocaChatOrdenavel,
  type JocaDestinoNaPasta,
} from "@t3tools/client-runtime/state/joca-pastas";
import { isListedThreadLineage } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { Atom } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useStableCallback } from "../../lib/useStableCallback";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadArrangementOpenAtom } from "../../state/thread-order";
import {
  steadyNavigationThreadShellsAtom,
  steadyShellsHoldingAtom,
  threadEnvironment,
} from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/** A folder of Home, as `jocaInicioItems` groups it. */
export interface JocaPastaDoInicio {
  readonly scopeKey: string;
  readonly title: string;
  readonly isScratch: boolean;
  readonly memberProjectRefs: ReadonlyArray<{
    readonly environmentId: string;
    readonly projectId: string;
  }>;
}

/** Home's folders and machine filter, written by Home; the mover and the sheet read them. */
export const jocaPastasDoInicioAtom = Atom.make<{
  readonly pastas: ReadonlyArray<JocaPastaDoInicio>;
  readonly environmentId: string | null;
}>({ pastas: [], environmentId: null }).pipe(Atom.keepAlive);

/** The folder whose «Arrange threads» sheet is open. */
export const jocaOrdenarPastaAtom = Atom.make<{ readonly scopeKey: string } | null>(null).pipe(
  Atom.keepAlive,
);

/** The folder a chat lists in. */
export function jocaPastaDoChat(
  pastas: ReadonlyArray<JocaPastaDoInicio>,
  chat: { readonly environmentId: string; readonly projectId: string },
): JocaPastaDoInicio | undefined {
  return pastas.find((pasta) =>
    pasta.memberProjectRefs.some(
      (ref) => ref.environmentId === chat.environmentId && ref.projectId === chat.projectId,
    ),
  );
}

/** A folder's normal chats in Home's order (manual; No project by attention first). */
export function jocaChatsDaPasta(
  pasta: JocaPastaDoInicio,
  shells: ReadonlyArray<EnvironmentThreadShell>,
  environmentId: string | null,
): EnvironmentThreadShell[] {
  const listados = shells.filter(
    (thread) =>
      thread.archivedAt === null &&
      isListedThreadLineage(thread.lineage) &&
      (environmentId === null || thread.environmentId === environmentId),
  );
  return (
    jocaFolders([pasta], listados, {
      keepEmpty: () => true,
      attention: (thread) => jocaAttentionRank(resolveThreadListStatus(thread)),
    })[0]?.threads ?? []
  );
}

/** «Arrange threads…» on a Home row: this chat's folder only; a chat with no folder gets the T3's sheet. */
export function jocaAbrirOrdenarPasta(thread: EnvironmentThreadShell) {
  const pasta = jocaPastaDoChat(appAtomRegistry.get(jocaPastasDoInicioAtom).pastas, thread);
  if (pasta === undefined) appAtomRegistry.set(threadArrangementOpenAtom, true);
  else appAtomRegistry.set(jocaOrdenarPastaAtom, { scopeKey: pasta.scopeKey });
}

/** The writes a move takes; null = refused (a chat to write sits on a machine that cannot). */
export function jocaPlanoDoMovimento(input: {
  readonly chats: ReadonlyArray<JocaChatOrdenavel>;
  readonly movido: string;
  readonly destino: JocaDestinoNaPasta;
  readonly reordenaveis: ReadonlySet<string>;
}) {
  return jocaPlanoNaPasta({
    ordenados: input.chats,
    movido: input.movido,
    destino: input.destino,
    gravaveis: new Set(
      input.chats.filter((chat) => input.reordenaveis.has(chat.environmentId)).map(jocaChaveDoChat),
    ),
  });
}

/** Moves a chat inside its folder; a refusal or a failed write says so in a dialog. */
export function useJocaMoverNaPasta() {
  const reorder = useAtomCommand(threadEnvironment.reorderActive, { reportFailure: false });
  const m = useMessages();
  return useStableCallback(
    async (thread: EnvironmentThreadShell, destino: JocaDestinoNaPasta): Promise<boolean> => {
      const falhou = (detalhe?: string) => {
        Dialog.alert(m(msg("Could not move the thread")), detalhe);
        return false;
      };
      // The rows on screen can be older than the server's while they wait to show (as the T3).
      if (appAtomRegistry.get(steadyShellsHoldingAtom)) return false;
      const { pastas, environmentId } = appAtomRegistry.get(jocaPastasDoInicioAtom);
      const pasta = jocaPastaDoChat(pastas, thread);
      const chats =
        pasta === undefined
          ? []
          : jocaChatsDaPasta(
              pasta,
              appAtomRegistry.get(steadyNavigationThreadShellsAtom),
              environmentId,
            );
      const plano = jocaPlanoDoMovimento({
        chats,
        movido: jocaChaveDoChat(thread),
        destino,
        reordenaveis: appAtomRegistry.get(threadListEnvironmentsAtom).activeReorderEnvironmentIds,
      });
      if (plano === null) return falhou();
      const porChave = new Map(chats.map((chat) => [jocaChaveDoChat(chat), chat]));
      for (const { chave, orderKey } of plano) {
        const alvo = porChave.get(chave);
        if (alvo === undefined) return falhou();
        const resultado = await reorder({
          environmentId: alvo.environmentId,
          input: { threadId: alvo.id, orderKey },
        });
        if (resultado._tag === "Failure") return falhou(String(Cause.squash(resultado.cause)));
      }
      return true;
    },
  );
}
