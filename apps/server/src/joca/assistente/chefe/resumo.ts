// JOCA: JOCA-CHEFE — o pedido de resumo que vai ao chat do JOCA quando um trabalhador acaba, os
// tetos (sem ciclos) e os avisos ao dono. Puro.
import type { MudancaNaVigia } from "../rotinas/verificacoes/trabalhadores.ts";
import type { AvisoNovo } from "../rotinas/tipos.ts";
import {
  JOCA_CHEFE_RESUMOS_POR_HORA,
  JOCA_CHEFE_RESUMOS_POR_TRABALHADOR,
  type PedidoDeResumo,
  type Trabalhador,
} from "./tipos.ts";

const HORA_MS = 3_600_000;

const cortar = (texto: string, max: number) =>
  texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;

const ESTADO: Record<MudancaNaVigia["tipo"], (minutos: number) => string> = {
  acabou: () => "acabou",
  erro: () => "parou com um erro",
  parado: (minutos) => `não avança há ${minutos} min`,
  // JOCA: JOCA-V2 — a doubt or request for the owner now wakes JOCA too.
  espera: () => "parou com uma dúvida ou pedido para o dono",
};

// JOCA: JOCA-V2 — what JOCA does with each kind of change, `ids` for `t3_thread_read`.
const INSTRUCAO: Record<MudancaNaVigia["tipo"], (ids: string) => string> = {
  acabou: (ids) =>
    `Lê o resultado com \`t3_thread_read\` (${ids}), confirma se ficou feito e resume ao dono em 2-3 linhas o que ficou feito e se ficou algo por decidir. Não lances trabalho novo nem mandes continuar sem o dono pedir.`,
  erro: (ids) =>
    `Lê o fim do fio com \`t3_thread_read\` (${ids}), explica ao dono a causa do erro em 2 linhas e pergunta se quer tentar de novo ou abrir o fio. Não tentes de novo sem o dono pedir.`,
  parado: (ids) =>
    `Lê o fim do fio com \`t3_thread_read\` (${ids}), diz ao dono em 2 linhas onde ficou e pergunta o que quer fazer. Não mandes continuar sem o dono pedir.`,
  espera: (ids) =>
    `Lê o fim do fio com \`t3_thread_read\` (${ids}), resume ao dono a dúvida em 2 linhas e pergunta o que quer responder. Quando o dono responder, reencaminha a resposta com \`joca_worker_manage\` (action: answer). Não respondas por ele.`,
};

interface NovidadeDoTrabalhador {
  readonly t: Trabalhador;
  readonly mudanca: MudancaNaVigia;
  readonly projeto: string | null;
}

function linhasDaNovidade({ t, mudanca, projeto }: NovidadeDoTrabalhador) {
  const titulo = t.titulo !== "" ? t.titulo : mudanca.fio.titulo;
  const onde =
    t.environmentId === null
      ? "esta máquina"
      : (t.maquina ?? mudanca.fio.maquina ?? t.environmentId);
  const ids =
    t.environmentId === null
      ? `threadId: ${t.threadId}`
      : `threadId: ${t.threadId}, environmentId: ${t.environmentId}`;
  return {
    estado: `O trabalhador «${titulo}» (${projeto ?? "projeto desconhecido"} · ${onde}) ${ESTADO[mudanca.tipo](mudanca.minutos)}. Tarefa: «${t.tarefa}».`,
    instrucao: INSTRUCAO[mudanca.tipo](ids),
  };
}

// JOCA: JOCA-V2 — several workers in one sweep go to JOCA as one message, never one turn each.
export function textoDasNovidades(novidades: ReadonlyArray<NovidadeDoTrabalhador>): string {
  const linhas = novidades.map(linhasDaNovidade);
  if (linhas.length === 1) {
    const { estado, instrucao } = linhas[0]!;
    return [`[Joca Studio] ${estado}`, instrucao].join("\n");
  }
  return [
    `[Joca Studio] ${linhas.length} trabalhadores têm novidades. Responde ao dono numa só mensagem, um ponto curto por trabalhador.`,
    ...linhas.map(({ estado, instrucao }, i) => `${i + 1}. ${estado} ${instrucao}`),
  ].join("\n");
}

/** At most 3 summaries per worker in 24 h and 10 per hour in all. */
export function podeResumir(
  t: Trabalhador,
  pedidosNaUltimaHora: number,
  agoraMs: number,
  // JOCA: JOCA-V2 — Onda 4 passes `maxProactivePerHour` here.
  porHora: number = JOCA_CHEFE_RESUMOS_POR_HORA,
): boolean {
  const ultimoDia = t.resumos.filter((em) => agoraMs - Date.parse(em) < 24 * HORA_MS);
  return ultimoDia.length < JOCA_CHEFE_RESUMOS_POR_TRABALHADOR && pedidosNaUltimaHora < porHora;
}

const alvo = (pedido: PedidoDeResumo) => ({
  environmentId: pedido.environmentId,
  threadId: pedido.threadId,
});

// JOCA: JOCA-V2 — one notice for a grouped summary, opening the first worker.
export function avisoDoResumo(pedidos: ReadonlyArray<PedidoDeResumo>, texto: string): AvisoNovo {
  const pedido = pedidos[0]!;
  const mais = pedidos.length > 1 ? ` e mais ${pedidos.length - 1}` : "";
  return {
    kind: "done",
    urgent: false,
    source: { type: "workers" },
    title: cortar(`Resumo: «${pedido.titulo}»${mais}`, 120),
    body: cortar(texto, 1200),
    target: alvo(pedido),
  };
}

export function avisoSemResumo(pedido: PedidoDeResumo): AvisoNovo {
  return {
    kind: "done",
    urgent: false,
    source: { type: "workers" },
    title: cortar(`Acabou: «${pedido.titulo}»`, 120),
    body: "O assistente não resumiu este trabalho; abre-o para ver o resultado.",
    target: alvo(pedido),
  };
}
