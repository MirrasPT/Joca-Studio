// JOCA: REG — tipos internos do registo, das regras por ação e dos limites de gasto do JOCA,
// partilhados pelas frentes 1 e 2.
import {
  IsoDateTime,
  JocaActionKind,
  ThreadId,
  TrimmedNonEmptyString,
  type JocaActionRulesPatch,
  type JocaActivityHistory,
  type JocaActivityHistoryInput,
  type JocaLogEntry,
  type JocaRegError,
  type JocaRulesSnapshot,
  type JocaSpendLimitsSetInput,
  type JocaSpendLimitsSnapshot,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

export type EntradaNova = Omit<JocaLogEntry, "id" | "at"> & { readonly at?: string };

export interface PedidoAoTravao {
  readonly threadId: ThreadId;
  readonly superficie: "t3" | "claude" | "fornecedor";
  readonly ferramenta: string;
  readonly argumentos: unknown;
  /** Where a terminal command runs, when the provider says. */
  readonly pasta?: string;
  /** The provider's name for this call, when it also says that the call ended. */
  readonly chamada?: string;
  /** The subagent that asks: it may go on after the turn of its chat has ended. */
  readonly deSubagente?: string;
  /** The tool's own server says it only reads. Nobody checked that it is so. */
  readonly declaradaSoLeitura?: boolean;
}

/** An action the owner must say yes to, in the words the notice shows. */
export interface AcaoParaODono {
  readonly tipo: "delete" | "publish";
  readonly descricao: string;
  /** The commits it is about and where they go: the «sim» is for these and no others. */
  readonly versoes?: ReadonlyArray<string>;
  /** The pushes it lets through Git's own hook, once each. */
  readonly passes?: ReadonlyArray<PasseDeEnvio>;
}

export interface PasseDeEnvio {
  /** The repository's own folder. */
  readonly repositorio: string;
  /** The folder the command runs in: the push has to leave from there. */
  readonly pasta: string;
  /** The address it goes to, as Git gives it to the hook. */
  readonly destino: string;
  /** The branch or tag it changes there; `refs/tags/*` is every tag. */
  readonly ref: string;
  /** Only these commits; null when the command itself makes them. */
  readonly versoes: ReadonlyArray<string> | null;
}

export type VereditoDoTravao =
  /** `aprovada`: the owner said yes to this very call, so nothing else asks about it. */
  | { readonly _tag: "Permitir"; readonly aprovada?: true }
  | { readonly _tag: "Bloquear"; readonly motivo: string }
  | { readonly _tag: "Pedir"; readonly motivo: string; readonly noticeId: string };

export interface PedidoDePagamento {
  readonly paymentId: string;
  readonly cardId: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly merchant: string;
  readonly threadId?: ThreadId;
}

export type AvaliacaoDoPagamento =
  | { readonly _tag: "Seguir" }
  | {
      readonly _tag: "Recusar";
      readonly razao: "inactive" | "currency" | "perPayment";
      readonly motivo: string;
    }
  | { readonly _tag: "Pausar"; readonly pausaId: string; readonly motivo: string };

export interface PagamentoEmPausa extends PedidoDePagamento {
  readonly pausaId: string;
  readonly criadoEm: string;
  readonly expiraEm: string;
}

export interface CartaoConhecido {
  readonly id: string;
  readonly label: string;
  readonly last4: string | null;
}

export const PedidoDeRegra = Schema.Struct({
  id: TrimmedNonEmptyString,
  noticeId: TrimmedNonEmptyString,
  /** sha256 hex */
  chave: TrimmedNonEmptyString,
  threadId: ThreadId,
  superficie: Schema.Literals(["t3", "claude", "fornecedor"]),
  ferramenta: Schema.String,
  tipo: JocaActionKind,
  descricao: Schema.String.check(Schema.isMaxLength(300)),
  estado: Schema.Literals(["aberto", "aprovado", "usado", "recusado", "expirou"]),
  criadoEm: IsoDateTime,
  expiraEm: IsoDateTime,
});
export type PedidoDeRegra = typeof PedidoDeRegra.Type;

export const JOCA_REG_PEDIDO_EXPIRY_MS = 24 * 60 * 60 * 1000;
export const JOCA_REG_PAUSA_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
export const JOCA_REG_DIR = "joca-reg";

export class JocaRegisto extends Context.Service<
  JocaRegisto,
  {
    /** Never fails; secrets are scrubbed here, before anything reaches the disk. */
    readonly registar: (entrada: EntradaNova) => Effect.Effect<void>;
    readonly recentes: (limite: number) => Effect.Effect<ReadonlyArray<JocaLogEntry>>;
    readonly historico: (
      input: JocaActivityHistoryInput,
    ) => Effect.Effect<JocaActivityHistory, JocaRegError>;
    /** YYYY-MM-DD (UTC), inclusive. */
    readonly desde: (diaUtc: string) => Effect.Effect<ReadonlyArray<JocaLogEntry>>;
    readonly mudancas: Stream.Stream<void>;
    readonly podar: Effect.Effect<void>;
  }
  // oxlint-disable-next-line effecttsgo/deterministic-keys -- o id é o literal do contrato REG.
>()("t3/joca/assistente/reg/JocaRegisto") {}

export class JocaRegras extends Context.Service<
  JocaRegras,
  {
    readonly ler: Effect.Effect<JocaRulesSnapshot>;
    readonly atualizar: (
      patch: JocaActionRulesPatch,
    ) => Effect.Effect<JocaRulesSnapshot, JocaRegError>;
    /** Never fails. */
    readonly decidir: (pedido: PedidoAoTravao) => Effect.Effect<VereditoDoTravao>;
    /**
     * Asks the owner whatever the rules say, in any thread: the GitHub rule. A kind the owner
     * blocked stays blocked. Never fails.
     */
    readonly pedirAoDono: (
      pedido: PedidoAoTravao,
      acao: AcaoParaODono,
    ) => Effect.Effect<VereditoDoTravao>;
    readonly observar: (pedido: PedidoAoTravao, resultado: unknown) => Effect.Effect<void>;
    readonly decidirPedido: (input: {
      readonly requestId: string;
      readonly decision: "approve" | "decline";
    }) => Effect.Effect<void, JocaRegError>;
    readonly expirarPedido: (requestId: string) => Effect.Effect<void>;
    /** Pay and buy are never "allow". */
    readonly regraPara: (tipo: JocaActionKind) => Effect.Effect<"allow" | "ask" | "block">;
    /** Expires requests and one-time licences (24 h). */
    readonly varrer: Effect.Effect<void>;
  }
  // oxlint-disable-next-line effecttsgo/deterministic-keys -- o id é o literal do contrato REG.
>()("t3/joca/assistente/reg/JocaRegras") {}

export class JocaLimites extends Context.Service<
  JocaLimites,
  {
    /** Never fails: an internal error refuses the payment. */
    readonly avaliarPagamento: (pedido: PedidoDePagamento) => Effect.Effect<AvaliacaoDoPagamento>;
    readonly ler: Effect.Effect<JocaSpendLimitsSnapshot>;
    readonly definir: (
      input: JocaSpendLimitsSetInput,
    ) => Effect.Effect<JocaSpendLimitsSnapshot, JocaRegError>;
    /** Expires pauses (7 days). */
    readonly varrer: Effect.Effect<void>;
  }
  // oxlint-disable-next-line effecttsgo/deterministic-keys -- o id é o literal do contrato REG.
>()("t3/joca/assistente/reg/JocaLimites") {}
