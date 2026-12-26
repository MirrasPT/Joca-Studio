// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- runs in the app's UI, outside an Effect runtime.
// JOCA: VOZ-LIVE — one request per sentence. It keeps the same ids until the server takes it,
// so a dropped connection or a reload sends it again without the server ever running it twice.
// One that will not be sent goes back to the person; it never goes later by itself.
import type {
  CommandId,
  EnvironmentId,
  MessageId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";

export interface PedidoDeVoz {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly texto: string;
  readonly modo: "juntar" | "corrigir";
  readonly commandId: CommandId;
  readonly messageId: MessageId;
  readonly feitoEm: number;
}

/** Where the requests on their way are kept, so they outlive the page or the app. */
export interface GuardaDePedidos {
  readonly ler: () => string | null;
  /** Null when there is nothing left to keep. */
  readonly gravar: (valor: string | null) => void;
}

const REPETIR_APOS_MS = [1_000, 2_000, 4_000, 8_000, 16_000];
/** An older request is no longer what the person is asking for. */
const VALE_DURANTE_MS = 5 * 60_000;
/** Gives a request that will not be sent back to the person. */
type Devolver = (pedido: PedidoDeVoz) => void;

export const pausa = (ms: number) =>
  new Promise<void>((resolve) => globalThis.setTimeout(resolve, ms));

export function criarFilaDePedidos(guarda: GuardaDePedidos) {
  const aSair = new Set<CommandId>();
  /** Never tried again: the person said stop, or its words went back to the message box. */
  const largados = new Set<CommandId>();
  /** Being handed to the server right now. */
  const aEntregar = new Set<CommandId>();
  /** Of a closed conversation: the attempt it gets is its only one. */
  const semRepetir = new Set<CommandId>();
  /** The last request of each chat, so they reach it in the order they were said. */
  const filaDoChat = new Map<string, Promise<unknown>>();

  const todos = (): ReadonlyArray<PedidoDeVoz> => {
    try {
      return JSON.parse(guarda.ler() ?? "[]") as PedidoDeVoz[];
    } catch {
      return [];
    }
  };
  const vale = (pedido: PedidoDeVoz) => Date.now() - pedido.feitoEm < VALE_DURANTE_MS;
  const guardados = () => todos().filter(vale);

  const gravar = (lista: ReadonlyArray<PedidoDeVoz>) => {
    try {
      guarda.gravar(lista.length === 0 ? null : JSON.stringify(lista));
    } catch {
      // A full or blocked storage only loses the resend after a reload.
    }
  };

  /** The requests of a chat that never got through, for an app that reloaded meanwhile. */
  const pedidosPorEnviar = (threadKey: string) =>
    guardados().filter((pedido) => pedido.threadKey === threadKey);

  const semEle = (commandId: CommandId) =>
    guardados().filter((outro) => outro.commandId !== commandId);

  /** The request's conversation closed: it is not tried again. */
  const enviarSemRepetir = (commandId: CommandId) => {
    semRepetir.add(commandId);
  };

  /** The conversation closed: what has not left goes back, and what is leaving gets no other try. */
  const recolherPedidos = (threadKey: string, devolver: Devolver) => {
    for (const pedido of pedidosPorEnviar(threadKey)) {
      if (aEntregar.has(pedido.commandId)) enviarSemRepetir(pedido.commandId);
      else {
        largados.add(pedido.commandId);
        gravar(semEle(pedido.commandId));
        devolver(pedido);
      }
    }
  };

  /** "Stop" said while a request could not get through: it is not sent later. */
  const largarPedidos = (threadKey: string) => {
    for (const pedido of pedidosPorEnviar(threadKey)) largados.add(pedido.commandId);
    gravar(guardados().filter((pedido) => pedido.threadKey !== threadKey));
  };

  /** Takes out the requests too old to send by themselves, for the person to have their words. */
  const tirarVencidos = (): ReadonlyArray<PedidoDeVoz> => {
    const vencidos = todos().filter((pedido) => !vale(pedido));
    if (vencidos.length > 0) gravar(guardados());
    return vencidos;
  };

  const enviarPedido = async (
    pedido: PedidoDeVoz,
    {
      entregar,
      devolver,
      esperar = pausa,
    }: {
      readonly entregar: (pedido: PedidoDeVoz) => Promise<void>;
      readonly devolver: Devolver;
      readonly esperar?: (ms: number) => Promise<void>;
    },
  ): Promise<void> => {
    if (aSair.has(pedido.commandId)) return;
    aSair.add(pedido.commandId);
    gravar([...semEle(pedido.commandId), pedido]);
    const anterior = filaDoChat.get(pedido.threadKey);
    const envio = (async () => {
      await anterior?.catch(() => {});
      for (let vez = 0; !largados.has(pedido.commandId); vez += 1) {
        aEntregar.add(pedido.commandId);
        const falha = await entregar(pedido).then(
          () => null,
          (erro: unknown) => ({ erro }),
        );
        aEntregar.delete(pedido.commandId);
        if (falha === null || largados.has(pedido.commandId)) break;
        const espera = semRepetir.has(pedido.commandId) ? undefined : REPETIR_APOS_MS[vez];
        if (espera === undefined) {
          // The person is told: from here on only they send it.
          gravar(semEle(pedido.commandId));
          devolver(pedido);
          throw falha.erro;
        }
        await esperar(espera);
      }
      gravar(semEle(pedido.commandId));
    })();
    filaDoChat.set(pedido.threadKey, envio);
    try {
      await envio;
    } finally {
      aSair.delete(pedido.commandId);
    }
  };

  /** For an app that was closed mid-send: the recent ones go again with the same ids, the old ones go back. */
  const retomar = (portas: Parameters<typeof enviarPedido>[1], falhou: (erro: unknown) => void) => {
    for (const pedido of tirarVencidos()) portas.devolver(pedido);
    for (const pedido of guardados()) void enviarPedido(pedido, portas).catch(falhou);
  };

  return {
    enviarPedido,
    enviarSemRepetir,
    recolherPedidos,
    largarPedidos,
    pedidosPorEnviar,
    retomar,
    tirarVencidos,
  };
}

export type FilaDePedidos = ReturnType<typeof criarFilaDePedidos>;
