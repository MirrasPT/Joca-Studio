// JOCA: VOZ-LIVE — envia o que se diz ao chat com a mesma fila do computador: repete com os mesmos
// ids quando a rede cai, e o que não seguir volta à caixa de mensagem. Os pedidos a caminho ficam
// guardados no telemóvel, para uma app fechada a meio não os perder.
import {
  criarFilaDePedidos,
  type PedidoDeVoz,
} from "@t3tools/client-runtime/joca/conversa-voz/fila-de-pedidos";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { JOCA_VOZ_PREFIXO } from "@t3tools/contracts";
import { File, Paths } from "expo-file-system";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadEnvironment } from "../../state/threads";
import {
  flushComposerDrafts,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
  setComposerDraftText,
} from "../../state/use-composer-drafts";

const ficheiro = () => new File(Paths.document, "joca-voz-pedidos.json");

export const fila = criarFilaDePedidos({
  ler: () => (ficheiro().exists ? ficheiro().textSync() : null),
  gravar: (valor) => {
    if (valor !== null) ficheiro().writeSync(valor);
    else if (ficheiro().exists) ficheiro().delete();
  },
});

/** Entrega ao servidor; o mesmo `commandId` nunca corre duas vezes. */
export async function entregar(pedido: PedidoDeVoz): Promise<void> {
  const resultado = await runAtomCommand(
    appAtomRegistry,
    threadEnvironment.startTurn,
    {
      environmentId: pedido.environmentId,
      input: {
        threadId: pedido.threadId,
        commandId: pedido.commandId,
        message: {
          messageId: pedido.messageId,
          role: "user",
          text: pedido.texto,
          attachments: [],
        },
        runtimeMode: pedido.runtimeMode,
        interactionMode: pedido.interactionMode,
        // Uma correção entra no turno em curso; o resto junta-se como o agente conseguir.
        dispatchMode: pedido.modo === "corrigir" ? "steer" : "auto",
      },
    },
    { reportFailure: false },
  );
  if (resultado._tag === "Failure") throw squashAtomCommandFailure(resultado);
}

/** Põe as palavras no fim da caixa de mensagem do chat, para a pessoa as enviar. */
export async function porNaCaixa(
  chat: Pick<PedidoDeVoz, "environmentId" | "threadId">,
  texto: string,
): Promise<void> {
  const ditas = texto.replace(JOCA_VOZ_PREFIXO, "");
  // Carrega os rascunhos guardados antes, ou este texto substituía o que lá estava.
  await flushComposerDrafts();
  const chave = scopedThreadKey(chat.environmentId, chat.threadId);
  const antes = getComposerDraftSnapshot(chave).text.trimEnd();
  const depois = antes === "" ? ditas : `${antes}\n${ditas}`;
  setComposerDraftText(chave, depois);
  rememberComposerDraftSelection(chave, depois, { start: depois.length, end: depois.length });
  // Já em disco: a app pode estar a sair do ecrã.
  await flushComposerDrafts();
}

export const devolverPedido = (pedido: PedidoDeVoz) => {
  porNaCaixa(pedido, pedido.texto).catch((erro: unknown) => {
    console.warn("[joca:voz] could not put the words in the message box", erro);
  });
};

/** Ao abrir a app: o que ficou a caminho segue; o que já é velho volta à caixa. */
export function retomarPedidos(falhou: (erro: unknown) => void): void {
  fila.retomar({ entregar, devolver: devolverPedido }, falhou);
}
