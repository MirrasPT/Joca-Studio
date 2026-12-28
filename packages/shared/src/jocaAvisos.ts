// O que se faz com um aviso, igual no servidor (push), na web, no computador e no telemóvel.
import type { JocaNotice } from "@t3tools/contracts";

import { temSinaisEscondidos, textoCortado } from "./approvalText.ts";

/** Cada botão de um aviso. O nome viaja no push e na ligação que o Android abre. */
export const DECISOES_DO_BOTAO = {
  approve: { decision: "approve" },
  decline: { decision: "decline" },
  once: { decision: "approve", scope: "once" },
  chat: { decision: "approve", scope: "chat" },
  always: { decision: "approve", scope: "always" },
  no: { decision: "decline" },
  run: { decision: "approve" },
  skip: { decision: "decline" },
  stop: { decision: "approve" },
  keep: { decision: "decline" },
  stopWaiting: { decision: "decline" },
  confirmOrder: { decision: "approve" },
  refuseOrder: { decision: "decline" },
} as const satisfies Record<
  string,
  { readonly decision: "approve" | "decline"; readonly scope?: "once" | "chat" | "always" }
>;
export type BotaoDoAviso = keyof typeof DECISOES_DO_BOTAO;

export const eBotaoDoAviso = (valor: string): valor is BotaoDoAviso =>
  Object.hasOwn(DECISOES_DO_BOTAO, valor);

type AvisoComBotoes = Pick<
  JocaNotice,
  "kind" | "status" | "action" | "body" | "confirm" | "incomplete" | "hidden" | "chatAlways"
>;

/** O que um «sim» deixa correr: só se aprova o que se leu todo. */
const aprovaUmPedido = ({ action }: Pick<JocaNotice, "action">): boolean =>
  action?.type === "approval" || action?.type === "permission" || action?.type === "rule";

/** O pedido desse aviso, para `joca.requestRead`, quando o cartão o tapa ou corta; senão null. */
export const pedidoPorMostrar = ({
  action,
  hidden,
}: Pick<JocaNotice, "action" | "hidden">): string | null =>
  hidden !== undefined && action !== undefined && "requestId" in action ? action.requestId : null;

/** Um pedido que ninguém consegue ver todo: deste aviso só se recusa. */
export const semOPedidoInteiro = (
  aviso: Pick<JocaNotice, "action" | "body" | "incomplete" | "hidden">,
): boolean =>
  aprovaUmPedido(aviso) &&
  pedidoPorMostrar(aviso) === null &&
  (aviso.incomplete === true || textoCortado(aviso.body));

/** Um pagamento à espera da pessoa, venha do cofre, de uma regra ou do teto de gastos. */
export const ePagamento = (action: JocaNotice["action"]): boolean =>
  action?.type === "payment" ||
  action?.type === "spendLimit" ||
  (action?.type === "rule" && (action.actionKind === "pay" || action.actionKind === "buy"));

const NUNCA_NUM_TOQUE: ReadonlyArray<string> = ["pay", "buy", "delete"];

/** Pagar, comprar e apagar nunca se aprovam num toque: só o passo de confirmar do cartão. */
export function pedeConfirmacao(aviso: Pick<JocaNotice, "action" | "confirm">): boolean {
  const { action } = aviso;
  if (aviso.confirm === true) return true;
  if (action?.type === "rule") {
    return NUNCA_NUM_TOQUE.includes(action.actionKind);
  }
  return action?.type === "proposal" && action.proposal.operation === "delete";
}

/** Every button that says yes opens the confirm step, «only this once» and «for good» included. */
export const botaoPedeConfirmacao = (
  botao: BotaoDoAviso,
  aviso: Pick<JocaNotice, "action" | "confirm">,
): boolean => DECISOES_DO_BOTAO[botao].decision === "approve" && pedeConfirmacao(aviso);

/** O aviso não tem o pedido todo e o cartão do chat mostra-o: é lá que se responde. */
export const respondeSeNoChat = (
  aviso: Pick<JocaNotice, "action" | "body" | "incomplete" | "hidden">,
): boolean =>
  (aviso.action?.type === "approval" || aviso.action?.type === "permission") &&
  semOPedidoInteiro(aviso);

/** Whether an order written by someone else counts, not one of the actions it leads to. */
const eOrdem = (action: JocaNotice["action"]): boolean =>
  action?.type === "rule" && action.order === true;

const soRecusar = ({ action }: Pick<JocaNotice, "action">): ReadonlyArray<BotaoDoAviso> => [
  eOrdem(action) ? "refuseOrder" : action?.type === "permission" ? "no" : "decline",
];

/**
 * Os botões do cartão dentro da app, o que avança primeiro. Pagamentos e aparelhos não têm nenhum:
 * abrem o ecrã de confirmar, que pede a prova de que é a pessoa. Enquanto não estiver `mostrado`, um
 * pedido tapado ou cortado só se recusa.
 */
export function botoesDoCartao(
  aviso: AvisoComBotoes,
  mostrado = false,
): ReadonlyArray<BotaoDoAviso> {
  if (aviso.kind !== "needsYou" || aviso.status !== "open" || respondeSeNoChat(aviso)) return [];
  if (semOPedidoInteiro(aviso) || (pedidoPorMostrar(aviso) !== null && !mostrado)) {
    return soRecusar(aviso);
  }
  if (eOrdem(aviso.action)) return ["confirmOrder", "refuseOrder"];
  const noChat: ReadonlyArray<BotaoDoAviso> = aviso.chatAlways === undefined ? [] : ["chat"];
  switch (aviso.action?.type) {
    case "approval":
    case "proposal":
      return ["approve", "decline"];
    case "rule":
      return ["approve", ...noChat, "decline"];
    // For good is only given in the chat, where the server takes it.
    case "permission":
      return ["once", ...noChat, "no"];
    case "missed":
      return ["run", "skip"];
    case "vaultWait":
      return ["stopWaiting"];
    case "longRun":
      return ["stop", "keep"];
    default:
      return [];
  }
}

/** What a card says of «always in this chat»: what it covers, or that this is asked every time. */
export const notaDoChat = (
  { chatAlways, everyTime }: Pick<JocaNotice, "chatAlways" | "everyTime">,
  botoes: ReadonlyArray<string>,
): { readonly phrase: string } | "everyTime" | null =>
  chatAlways !== undefined && botoes.includes("chat")
    ? { phrase: chatAlways }
    : everyTime === true && botoes.length > 0
      ? "everyTime"
      : null;

/** Quanto do corpo cada aviso mostra. Um que corte o pedido não traz botões. */
export interface LimiteDoAviso {
  readonly caracteres: number;
  readonly linhas: number;
}
export const NO_AVISO_DO_SISTEMA: LimiteDoAviso = { caracteres: 200, linhas: 4 };
export const NO_AVISO_DO_TELEMOVEL: LimiteDoAviso = { caracteres: 400, linhas: 12 };

/** Whether a notice shows all of `corpo`. The server asks it too, before it takes a yes from one. */
export const cabeNoAviso = (corpo: string, limite: LimiteDoAviso): boolean =>
  corpo.length <= limite.caracteres &&
  corpo.split("\n").length <= limite.linhas &&
  // The system draws them as they are, not by their names as a card of ours does.
  !temSinaisEscondidos(corpo);

/**
 * Os botões do aviso do sistema (computador e telemóvel). Só os tem quando mostra o pedido inteiro: um
 * que não cabe responde-se na app, e nunca fica só com o «Não».
 */
export function botoesDoAviso(
  aviso: AvisoComBotoes,
  limite: LimiteDoAviso,
): ReadonlyArray<BotaoDoAviso> {
  switch (aviso.action?.type) {
    // Uma rotina por correr ou demorada não aprova um texto: o título diz tudo.
    case "missed":
    case "longRun":
      return botoesDoCartao(aviso);
    default:
      if (aviso.kind !== "needsYou" || aviso.status !== "open" || respondeSeNoChat(aviso)) {
        return [];
      }
      return !pedeConfirmacao(aviso) && aviso.incomplete !== true && cabeNoAviso(aviso.body, limite)
        ? // It does not say what «always in this chat» covers: that is chosen on the card.
          botoesDoCartao(aviso).filter((botao) => botao !== "chat")
        : [];
  }
}

/**
 * O pedido que o aviso mostra agora. Um aviso pode passar ao pedido seguinte com o mesmo `id`: a resposta
 * leva este valor, e o servidor recusa-a se já for outro.
 */
export function pedidoDoAviso(aviso: Pick<JocaNotice, "action" | "createdAt">): string {
  const { action } = aviso;
  if (action?.type === "missed") return action.firstDueAt;
  return action !== undefined && "requestId" in action ? action.requestId : aviso.createdAt;
}

// O servidor arranca com a app e avisa das rotinas falhadas antes de a janela estar pronta.
const ANTES_DE_ABRIR_MS = 5 * 60_000;

/**
 * Abertos, fora do silêncio, ainda não mostrados, e criados (ou chamados) depois de `desdeIso`, o
 * arranque. Com `osQueEsperam`, também os de antes que ainda esperam resposta: quem o pede guarda
 * `vistos` entre arranques, para não os repetir.
 */
export function avisosPorMostrar<Aviso extends JocaNotice>(
  vistos: ReadonlySet<string>,
  snapshot: { readonly notices: ReadonlyArray<Aviso> },
  desdeIso: string,
  {
    osQueEsperam = false,
    aparelho,
  }: { readonly osQueEsperam?: boolean; readonly aparelho?: JocaNotice["onlyOn"] } = {},
): ReadonlyArray<Aviso> {
  const desde = Date.parse(desdeIso);
  return snapshot.notices.filter(
    (aviso) =>
      aviso.status === "open" &&
      !aviso.quiet &&
      (aviso.onlyOn === undefined || aparelho === undefined || aviso.onlyOn === aparelho) &&
      !vistos.has(chaveDoAviso(aviso)) &&
      ((osQueEsperam && aviso.kind === "needsYou") ||
        Date.parse(aviso.calledAt ?? aviso.createdAt) >=
          (aviso.action?.type === "missed" ? desde - ANTES_DE_ABRIR_MS : desde)),
  );
}

export const INTERVALO_ENTRE_TOQUES_MS = 30_000;

/**
 * Cem avisos seguidos não dão cem toques: dentro do intervalo os seguintes aparecem sem som. Um alarme
 * toca sempre.
 */
export function criarToque(agora: () => number) {
  let ultimo = Number.NEGATIVE_INFINITY;
  return (alarme = false): boolean => {
    const instante = agora();
    const passou = instante - ultimo;
    // A clock set back must not silence what comes until it catches up.
    if (!alarme && passou >= 0 && passou < INTERVALO_ENTRE_TOQUES_MS) return false;
    ultimo = instante;
    return true;
  };
}

/** What shows outside the app, on a locked screen too. */
export const corpoNoSistema = (aviso: Pick<JocaNotice, "body" | "lockBody">): string =>
  aviso.lockBody ?? aviso.body;

/** O que o telemóvel recebe de um aviso, por push ou da própria app quando está aberta. */
export function dadosParaTelemovel(aviso: JocaNotice, ambiente: string) {
  // The phone shows less than the computer, so it does its own count.
  const botoes = botoesDoAviso(aviso, NO_AVISO_DO_TELEMOVEL);
  const { caracteres } = NO_AVISO_DO_TELEMOVEL;
  const corpo = corpoNoSistema(aviso);
  return {
    joca_kind: "aviso",
    aviso_id: aviso.id,
    visto: pedidoDoAviso(aviso),
    kind: aviso.kind,
    title: aviso.title,
    body: corpo.length <= caracteres ? corpo : `${corpo.slice(0, caracteres - 1)}…`,
    // Read by an app from before `botoes`, which draws both buttons when "1": never for a request
    // that only declines here. Payments and devices keep it: theirs open the screen that confirms.
    decidable:
      botoes.some((botao) => DECISOES_DO_BOTAO[botao].decision === "approve") ||
      aviso.action?.type === "payment" ||
      aviso.action?.type === "approver"
        ? "1"
        : "0",
    botoes: botoes.join(","),
    joca_env: ambiente,
  };
}

/** A notice's name on a client, whose list is every machine's: two machines can hold the same `id`. */
export const idDaNotificacao = (maquina: string | undefined, id: string): string =>
  maquina === undefined || maquina === "" ? id : `${maquina}|${id}`;

export const lerIdDaNotificacao = (
  nome: string,
): { readonly maquina: string | undefined; readonly id: string } => {
  const corte = nome.indexOf("|");
  return corte === -1
    ? { maquina: undefined, id: nome }
    : { maquina: nome.slice(0, corte), id: nome.slice(corte + 1) };
};

/** A notice as a client holds it, with the machine it lives on when there is one. */
type NaApp<Aviso> = Aviso & { readonly maquina?: string | undefined };

/** O mesmo `id` volta com outra falha da rotina, ou passa ao pedido seguinte: a chave leva o pedido. */
export const chaveDoAviso = (
  aviso: NaApp<Pick<JocaNotice, "id" | "createdAt" | "action">>,
): string => `${idDaNotificacao(aviso.maquina, aviso.id)}\n${pedidoDoAviso(aviso)}`;

/** Dos avisos no ecrã (`idDaNotificacao`), os que já foram respondidos ou vistos noutro aparelho. */
export function avisosPorFechar(
  mostrados: Iterable<string>,
  snapshot: { readonly notices: ReadonlyArray<NaApp<Pick<JocaNotice, "id" | "status">>> },
): ReadonlyArray<string> {
  const abertos = new Map(
    snapshot.notices.map((aviso) => [
      idDaNotificacao(aviso.maquina, aviso.id),
      aviso.status === "open",
    ]),
  );
  return [...mostrados].filter((nome) => abertos.get(nome) === false);
}

/**
 * Of those on screen (`idDaNotificacao` to `pedidoDoAviso`), the ones whose next request came in
 * quiet hours: nothing takes their place, and what they ask was already answered.
 */
export function avisosUltrapassados(
  mostrados: ReadonlyMap<string, string>,
  snapshot: {
    readonly notices: ReadonlyArray<
      NaApp<Pick<JocaNotice, "id" | "status" | "quiet" | "action" | "createdAt">>
    >;
  },
): ReadonlyArray<string> {
  return snapshot.notices.flatMap((aviso) => {
    const nome = idDaNotificacao(aviso.maquina, aviso.id);
    const visto = mostrados.get(nome);
    return visto !== undefined &&
      aviso.status === "open" &&
      aviso.quiet &&
      pedidoDoAviso(aviso) !== visto
      ? [nome]
      : [];
  });
}
