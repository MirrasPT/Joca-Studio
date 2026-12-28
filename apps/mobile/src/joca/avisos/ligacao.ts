import { type BotaoDoAviso, eBotaoDoAviso } from "@t3tools/shared/jocaAvisos";

// Joca Studio (ROT): a ligação `<scheme>://joca/avisos?id=…&visto=…&decisao=<botão>` que a notificação
// Android abre. O código nativo não decide nada: a app, já autenticada, é que chama `joca.noticeDecide`.
export interface LigacaoDeAviso {
  readonly id: string;
  /** O pedido que a notificação mostrava. */
  readonly visto: string | null;
  readonly decisao: BotaoDoAviso | null;
  /** O código de uso único do botão. Sem ele a ligação só abre o cartão. */
  readonly codigo: string | null;
  /** A máquina de onde veio o aviso, quando a notificação a diz. */
  readonly ambiente: string | null;
}

// Notificações que já estavam no ecrã quando a app foi atualizada.
const ANTIGAS = new Map<string, BotaoDoAviso>([
  ["aprovar", "approve"],
  ["recusar", "decline"],
]);

export function lerLigacao(params: unknown): LigacaoDeAviso | null {
  if (typeof params !== "object" || params === null) return null;
  const { id, visto, decisao, codigo, env } = params as {
    readonly id?: unknown;
    readonly visto?: unknown;
    readonly decisao?: unknown;
    readonly codigo?: unknown;
    readonly env?: unknown;
  };
  if (typeof id !== "string" || id.trim() === "") return null;
  return {
    id: id.trim(),
    visto: typeof visto === "string" && visto.trim() !== "" ? visto.trim() : null,
    decisao:
      typeof decisao !== "string"
        ? null
        : // Always in a chat is only given on the card, which says what it covers.
          eBotaoDoAviso(decisao) && decisao !== "chat"
          ? decisao
          : (ANTIGAS.get(decisao) ?? null),
    codigo: typeof codigo === "string" && codigo !== "" ? codigo : null,
    ambiente: typeof env === "string" && env !== "" ? env : null,
  };
}

/**
 * COFRE-SRV: o que fazer com a ligação quando os avisos já chegaram. Um pagamento nunca se decide pela
 * ligação: abre o ecrã de aprovar (toque e impressão digital); «recusar» também só abre, para o dono ver o
 * que recusa. Um aparelho autoriza-se no computador. O resto decide como antes; um aviso fora da lista
 * vai ao servidor, que recusa `joca.noticeDecide` num pagamento.
 */
export type AcaoDaLigacao =
  | { readonly tipo: "esperar" }
  | { readonly tipo: "nada" }
  | { readonly tipo: "abrirPagamento"; readonly paymentId: string }
  | {
      readonly tipo: "decidirAviso";
      readonly id: string;
      readonly visto: string;
      readonly botao: BotaoDoAviso;
      readonly codigo: string;
    };

export function acaoDaLigacao(
  ligacao: Omit<LigacaoDeAviso, "ambiente"> | null,
  notices:
    | ReadonlyArray<{ readonly id: string; readonly action?: { readonly type: string } }>
    | undefined,
): AcaoDaLigacao {
  if (ligacao === null) return { tipo: "nada" };
  if (notices === undefined) return { tipo: "esperar" };
  const action = notices.find((notice) => notice.id === ligacao.id)?.action;
  if (action?.type === "payment" && "paymentId" in action && typeof action.paymentId === "string") {
    return { tipo: "abrirPagamento", paymentId: action.paymentId };
  }
  if (action?.type === "payment" || action?.type === "approver") return { tipo: "nada" };
  // Uma notificação antiga não diz que pedido mostrava, e uma ligação feita por outro não traz
  // código: fica no ecrã para a pessoa responder aí.
  return ligacao.decisao === null || ligacao.visto === null || ligacao.codigo === null
    ? { tipo: "nada" }
    : {
        tipo: "decidirAviso",
        id: ligacao.id,
        visto: ligacao.visto,
        botao: ligacao.decisao,
        codigo: ligacao.codigo,
      };
}
