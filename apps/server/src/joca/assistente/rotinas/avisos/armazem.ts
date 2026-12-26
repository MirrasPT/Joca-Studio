// JOCA: ROT — a lista de avisos, pura: o mais recente primeiro, com teto.
import type { JocaNotice, RuntimeRequestId } from "@t3tools/contracts";

export const MAXIMO_DE_AVISOS = 200;
export const DIAS_DOS_FECHADOS = 30;
/** How the notice of a routine the brake stopped starts. */
export const PREFIXO_DA_PARAGEM = "stopped:";

export const juntar = (
  lista: ReadonlyArray<JocaNotice>,
  aviso: JocaNotice,
): ReadonlyArray<JocaNotice> => [aviso, ...lista.filter((item) => item.id !== aviso.id)];

/** Closed notices leave after 30 days; over the cap the oldest closed ones go first. */
export const podar = (lista: ReadonlyArray<JocaNotice>, agora: Date): ReadonlyArray<JocaNotice> => {
  const limite = agora.getTime() - DIAS_DOS_FECHADOS * 24 * 60 * 60 * 1000;
  let restantes = lista.filter(
    (aviso) => aviso.status === "open" || Date.parse(aviso.createdAt) >= limite,
  );
  let excesso = restantes.length - MAXIMO_DE_AVISOS;
  if (excesso <= 0) return restantes;
  const sair = new Set<string>();
  // A refused stop that left the list would be asked again at the next start, so it goes last.
  for (const poupar of [true, false]) {
    for (let index = restantes.length - 1; index >= 0 && excesso > 0; index--) {
      const aviso = restantes[index]!;
      if (aviso.status === "open" || sair.has(aviso.id)) continue;
      if (poupar && aviso.id.startsWith(PREFIXO_DA_PARAGEM)) continue;
      sair.add(aviso.id);
      excesso--;
    }
  }
  restantes = restantes.filter((aviso) => !sair.has(aviso.id));
  return restantes.slice(0, MAXIMO_DE_AVISOS);
};

export const contarAbertos = (lista: ReadonlyArray<JocaNotice>): number =>
  lista.filter((aviso) => aviso.status === "open").length;

/** The notice already made for this runtime request, so it is never made twice. */
export const porPedido = (
  lista: ReadonlyArray<JocaNotice>,
  requestId: RuntimeRequestId,
): JocaNotice | undefined =>
  lista.find(
    (aviso) =>
      (aviso.action?.type === "approval" || aviso.action?.type === "question") &&
      aviso.action.requestId === requestId,
  );

const pedidoDoFornecedor = (aviso: JocaNotice) =>
  aviso.action?.type === "approval" || aviso.action?.type === "question"
    ? aviso.action.requestId
    : undefined;

/**
 * The chats' watcher says nothing another notice already says about the same request, and a chat
 * that ended is not told twice by the workers' watch. A brought copy speaks for another computer.
 */
export const mesmoAssunto = (aberto: JocaNotice, novo: JocaNotice): boolean => {
  if (aberto.fromCopy) return false;
  const pedido = novo.source.chat === true ? pedidoDoFornecedor(novo) : undefined;
  if (pedido !== undefined) return pedidoDoFornecedor(aberto) === pedido;
  return (
    novo.kind === "done" &&
    novo.source.type === "workers" &&
    aberto.kind === "done" &&
    aberto.source.chat === true &&
    novo.target !== undefined &&
    aberto.target?.threadId === novo.target.threadId &&
    aberto.target.environmentId === novo.target.environmentId
  );
};
