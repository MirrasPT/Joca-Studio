// JOCA: VOZ-LIVE — sends what is said to its chat; see `filaDePedidos` for the retries. What will
// not be sent goes to the message box.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  CommandId,
  JOCA_VOZ_PREFIXO,
  type EnvironmentId,
  type ProviderInteractionMode,
  type RuntimeMode,
  type ThreadId,
  type UploadChatImageAttachment,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useLayoutEffect, useRef } from "react";

import { toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { readFileAsDataUrl } from "~/lib/imageCompression";
import { newMessageId, randomUUID } from "~/lib/utils";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { aoFecharConversa, conversaPorVozAtiva } from "./estado";
import {
  enviarPedido,
  enviarSemRepetir,
  pausa,
  pedidosPorEnviar,
  recolherPedidos,
  type PedidoDeVoz,
} from "./filaDePedidos";
import type { DoEcra } from "./usePartilhaDoEcra";
import { textoDoEcra } from "~/joca/i18n/texto";

/** Shows the words in the message box of their chat, for the person to send them again. */
export const porNaCaixa = (pedido: Pick<PedidoDeVoz, "environmentId" | "threadId" | "texto">) => {
  const caixa = useComposerDraftStore.getState();
  const chat = scopeThreadRef(pedido.environmentId, pedido.threadId);
  const antes = caixa.getComposerDraft(chat)?.prompt.trimEnd() ?? "";
  const ditas = pedido.texto.replace(JOCA_VOZ_PREFIXO, "");
  caixa.setPrompt(chat, antes === "" ? ditas : `${antes}\n${ditas}`);
};

// Closing the conversation takes back what has not left.
aoFecharConversa((threadKey) => recolherPedidos(threadKey, porNaCaixa));

const comNota = (texto: string, visto: { readonly nota: string | null } | undefined) =>
  visto?.nota ? `${texto}\n\n${visto.nota}` : texto;

/** The pictures of the shared screen, as a message carries them. They are only kept in memory. */
const anexar = async ({ imagens, nota }: DoEcra) => ({
  nota,
  anexos: await Promise.all(
    imagens.map(async (imagem): Promise<UploadChatImageAttachment> => ({
      type: "image",
      name: imagem.name,
      mimeType: imagem.type,
      sizeBytes: imagem.size,
      dataUrl: await readFileAsDataUrl(imagem),
    })),
  ),
});
type Anexado = Awaited<ReturnType<typeof anexar>>;

/** Hands one request to the server, and says so when it will not be taken. */
function useEntregaDeVoz() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  return useStableCallback(async (pedido: PedidoDeVoz, visto?: Anexado) => {
    const result = await startTurn({
      environmentId: pedido.environmentId,
      input: {
        threadId: pedido.threadId,
        commandId: pedido.commandId,
        message: {
          messageId: pedido.messageId,
          role: "user",
          text: comNota(pedido.texto, visto),
          attachments: visto?.anexos ?? [],
        },
        runtimeMode: pedido.runtimeMode,
        interactionMode: pedido.interactionMode,
        // A correction enters the turn under way; anything else joins it as the provider can.
        dispatchMode: pedido.modo === "corrigir" ? "steer" : "auto",
      },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
  });
}

/** Sends again what a reload interrupted, once the chat is on screen. */
export function useReenvioDaConversa(threadKey: string) {
  const entregar = useEntregaDeVoz();
  const gt = useGT();
  const avisarDaFalha = useStableCallback((error: unknown) => {
    toastManager.add({
      type: "error",
      title: gt`Could not send what you said`,
      description: error instanceof Error ? textoDoEcra(error.message) : textoDoEcra(String(error)),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resends what a reload interrupted, once the chat is on screen again
  useEffect(() => {
    for (const pedido of pedidosPorEnviar(threadKey))
      void enviarPedido(pedido, { entregar, devolver: porNaCaixa }).catch(avisarDaFalha);
  }, [threadKey, entregar, avisarDaFalha]);
}

/** Sends a spoken request to a chat. */
export function useEnvioDaConversa(input: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  /** False for a chat not started yet. */
  readonly noServidor: boolean;
  /** Archived or deleted. */
  readonly acabado: boolean;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  /** Sends the first message through the composer, which starts the chat. */
  readonly comecar: (texto: string, imagens?: ReadonlyArray<File>) => Promise<void>;
}) {
  const entregar = useEntregaDeVoz();
  const aComecar = useRef<Promise<unknown> | null>(null);
  const atual = useRef(input);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest chat to a sentence that waited for it to start
  useLayoutEffect(() => {
    atual.current = input;
  });

  // Bound to this render's chat: what was said there goes there, even once another is on screen.
  return async (
    texto: string,
    modo: "juntar" | "corrigir",
    ecra?: Promise<DoEcra>,
  ): Promise<void> => {
    let chat = input;
    // A screen that cannot be pictured never holds back what was said.
    const doEcra = ecra?.catch(() => undefined);
    while (!chat.noServidor && !atual.current.acabado) {
      const anterior = aComecar.current;
      if (anterior === null) {
        const comecar = atual.current.comecar;
        const envio = doEcra
          ? doEcra.then((visto) => comecar(comNota(texto, visto), visto?.imagens))
          : comecar(texto);
        // Held a moment after it settles, while the new chat reaches this client.
        aComecar.current = envio
          .catch(() => {})
          .then(() => pausa(2_000))
          .finally(() => {
            aComecar.current = null;
          });
        return envio;
      }
      // The composer takes one message at a time: the next sentence waits for the chat.
      await anterior;
      chat = atual.current;
    }
    if (chat.threadId === null) throw new Error("There is no chat to send this to.");
    // Archived or deleted meanwhile: nothing follows it there, and the words are not lost.
    if (atual.current.acabado)
      return porNaCaixa({ environmentId: chat.environmentId, threadId: chat.threadId, texto });
    const commandId = CommandId.make(randomUUID());
    // Written out after its conversation closed: it still goes, but is not tried again later.
    if (conversaPorVozAtiva() !== chat.threadKey) enviarSemRepetir(commandId);
    const anexado = doEcra?.then((visto) => visto && anexar(visto)).catch(() => undefined);
    await enviarPedido(
      {
        threadKey: chat.threadKey,
        environmentId: chat.environmentId,
        threadId: chat.threadId,
        runtimeMode: chat.runtimeMode,
        interactionMode: chat.interactionMode,
        texto,
        modo,
        commandId,
        messageId: newMessageId(),
        feitoEm: Date.now(),
      },
      {
        entregar: async (pedido) => entregar(pedido, await anexado),
        devolver: porNaCaixa,
      },
    );
  };
}
