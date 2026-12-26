// JOCA: COFRE-SRV — tipos internos do cofre no servidor (palavras-passe, cartões, aprovadores e
// pagamentos), partilhados pelas frentes 1 (cofre) e 2 (navegador). Contrato COFRE-SRV §1.4.
import type {
  EnvironmentId,
  JocaApproverDecideInput,
  JocaApproverEnrollInput,
  JocaApproverEnrollmentView,
  JocaApproverEnrollResult,
  JocaCofreDesktopPedido,
  JocaCofreDesktopResposta,
  JocaPayFields,
  JocaPayInput,
  JocaPaymentDecideInput,
  JocaPaymentView,
  JocaPayResult,
  JocaPersonalValues,
  JocaRecoveryConfirmInput,
  JocaRecoveryPhrase,
  JocaRecoveryStartInput,
  JocaVaultAsideList,
  JocaVaultCard,
  JocaVaultCardAddInput,
  JocaVaultCardRemoveInput,
  JocaVaultCardUpdateInput,
  JocaVaultChallenge,
  JocaVaultChallengeInput,
  JocaVaultChangeMarkInput,
  JocaVaultError,
  JocaVaultImportApplyInput,
  JocaVaultImportPlan,
  JocaVaultImportPlanInput,
  JocaVaultImportResult,
  JocaVaultItemRevealed,
  JocaVaultItemRevealInput,
  JocaVaultItemSaveInput,
  JocaVaultItemsList,
  JocaVaultMoveCancelInput,
  JocaVaultMoveExpected,
  JocaVaultMoveExpectInput,
  JocaVaultMoveInput,
  JocaVaultProof,
  JocaVaultProofAction,
  JocaVaultStatus,
  JocaVaultVersionInput,
  JocaVaultVersionRevealInput,
  JocaVaultVersionsList,
  P256PublicJwk,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";

import type { PagamentoEmPausa } from "../assistente/reg/tipos.ts";
import type { PedidoDeCopia, RespostaDeCopia } from "../copias/recebidas.ts";
import type { SeccaoDeCopia } from "../copias/seccoes.ts";
import type { ItemParaPreencher } from "./itens.ts";
import type { PedidoDeMudanca, RespostaDeMudanca } from "./mudanca.ts";
import type { PedidoAssinado } from "./pedidos.ts";
import type { EmbrulhoDaFrase } from "./recuperacao/frase.ts";

export const JOCA_COFRE_DIR = "joca-cofre";
export const JOCA_COFRE_MAGIC = "JCOF1";
export const JOCA_COFRE_AAD = "joca-cofre-v1";
export const JOCA_COFRE_PAR_INFO = "joca-cofre-par-v1";
export const JOCA_PAGAMENTO_EXPIRA_MS = 15 * 60 * 1000;
export const JOCA_INSCRICAO_EXPIRA_MS = 15 * 60 * 1000;
export const JOCA_SEGREDOS_TTL_MS = 24 * 60 * 60 * 1000;
export const JOCA_DESAFIO_PREFIXO = "joca-cofre-aprovacao-v1";

export interface EntradaLogin {
  readonly id: string;
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastUsedAt?: number;
  readonly nota?: string;
  /** A second login for the same site and user, kept from an import: filling uses the other one. */
  readonly reserva?: boolean;
  /** What it was before each change, newest first. */
  readonly anteriores?: ReadonlyArray<VersaoDoLogin>;
}

export interface VersaoDoLogin {
  /** Its own name; older saves have none. */
  readonly vid?: string;
  /** When it stopped being the current one. */
  readonly ate: number;
  readonly username: string;
  readonly password: string;
  readonly nota?: string;
}

export interface VersaoDoItem {
  readonly vid?: string;
  readonly ate: string;
  readonly label: string;
  readonly sites: ReadonlyArray<string>;
  /** `pin` and `apiKey`. */
  readonly valor?: string;
  readonly totp?: SegredoTotp;
  readonly dados?: JocaPersonalValues;
}

export interface CartaoGuardado {
  readonly id: string;
  readonly label: string;
  readonly brand: string;
  readonly last4: string;
  readonly expMonth: number;
  readonly expYear: number;
  readonly holder: string;
  readonly number: string;
  readonly cvc: string;
  readonly rev: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AprovadorGuardado {
  readonly id: string;
  readonly label: string;
  /** `desktop`: the computer the vault moved from. */
  readonly platform: "desktop" | "android" | "ios";
  readonly publicKeyJwk: P256PublicJwk;
  readonly createdAt: string;
}

export interface SegredoTotp {
  /** Base32, as the site gave it. */
  readonly chave: string;
  readonly algoritmo: "sha1" | "sha256" | "sha512";
  readonly digitos: number;
  readonly periodo: number;
}

interface ItemComum {
  readonly id: string;
  readonly label: string;
  /** Origins it fills on. */
  readonly sites: ReadonlyArray<string>;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly anteriores?: ReadonlyArray<VersaoDoItem>;
}
export type ItemGuardado = ItemComum &
  (
    | { readonly kind: "totp"; readonly totp: SegredoTotp }
    | { readonly kind: "pin" | "apiKey"; readonly valor: string }
    | { readonly kind: "personal"; readonly dados: JocaPersonalValues }
  );

/** The copies' key and what the phrase opens. The phrase itself is nowhere. */
export interface RecuperacaoGuardada {
  readonly chaveDasCopias: string;
  readonly embrulho: EmbrulhoDaFrase;
  readonly confirmadaEm: string;
}

export interface CofreGuardado {
  readonly versao: 1;
  readonly cofreId: string;
  readonly criadoEm: string;
  readonly par: { readonly privadaPkcs8: string };
  readonly logins: ReadonlyArray<EntradaLogin>;
  readonly nunca: ReadonlyArray<string>;
  readonly cartoes: ReadonlyArray<CartaoGuardado>;
  readonly aprovadores: ReadonlyArray<AprovadorGuardado>;
  /** Absent in a vault from before these existed. */
  readonly itens?: ReadonlyArray<ItemGuardado>;
  readonly recuperacao?: RecuperacaoGuardada;
  /** Where it lived before, and until when. */
  readonly moradas?: ReadonlyArray<{
    readonly maquina: EnvironmentId;
    readonly nome: string;
    readonly ate: string;
  }>;
}

export type EstadoDoCofre = "aberto" | "sem-chave" | "ilegivel" | "remoto" | "remoto-indisponivel";

export interface CampoDoCheckout {
  readonly selector: string;
  readonly origin: string;
  readonly format?: string;
}

export interface PreparacaoDoCheckout {
  readonly pageOrigin: string;
  readonly documento: string;
  readonly campos: {
    readonly number: CampoDoCheckout;
    readonly expiry?: CampoDoCheckout;
    readonly expiryMonth?: CampoDoCheckout;
    readonly expiryYear?: CampoDoCheckout;
    readonly cvc?: CampoDoCheckout;
    readonly holder?: CampoDoCheckout;
  };
  readonly submit: CampoDoCheckout & { readonly nome: string };
}

export type ResultadoDaEntrada =
  | { readonly _tag: "Submetido" }
  | { readonly _tag: "NaoEntrou"; readonly motivo: string }
  | { readonly _tag: "Incerto"; readonly motivo: string };

export interface MaosDoCofre {
  readonly preparar: (input: {
    readonly threadId: ThreadId;
    readonly tabId: string;
    readonly fields: JocaPayFields;
    readonly submit: string;
  }) => Promise<PreparacaoDoCheckout | { readonly erro: string }>;
  readonly entrar: (input: {
    readonly threadId: ThreadId;
    readonly tabId: string;
    readonly preparacao: PreparacaoDoCheckout;
    readonly cartao: {
      readonly number: string;
      readonly cvc: string;
      readonly holder: string;
      readonly expMonth: number;
      readonly expYear: number;
    };
  }) => Promise<ResultadoDaEntrada>;
  readonly preencherItem: (input: {
    readonly threadId: ThreadId;
    readonly tabId: string;
    readonly refs: ReadonlyArray<string>;
    /** Asked with the origin the page really has. */
    readonly valores: (origin: string) => Promise<ItemParaPreencher>;
    readonly validoMs: number;
  }) => Promise<
    | { readonly ok: true; readonly label: string; readonly origin: string }
    | { readonly erro: string }
  >;
}

export type PedidoDeLogin = {
  readonly origin: string;
  readonly id?: string;
  readonly username?: string;
};

export type LoginParaPreencher =
  | {
      readonly ok: true;
      readonly entrada: {
        readonly origin: string;
        readonly username: string;
        readonly password: string;
      };
    }
  | {
      readonly ok: false;
      readonly reason: "unavailable" | "noLogin" | "ambiguous";
      readonly usernames?: ReadonlyArray<string>;
    };

/** Never rejects. */
export type FonteDeLogins = (pedido: PedidoDeLogin) => Promise<LoginParaPreencher>;
/** Never rejects. */
export type ExecutorDoCofre = (pedido: JocaCofreDesktopPedido) => Promise<JocaCofreDesktopResposta>;

export interface PagamentoGuardado {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly tabId: string;
  readonly cardId: string;
  readonly cardRev: number;
  readonly amountMinor: number;
  readonly currency: string;
  readonly merchant: string;
  /** Null while paused by the spending limits: the page is prepared again when it resumes. */
  readonly preparacao: PreparacaoDoCheckout | null;
  /** The refs JOCA gave, kept to prepare a paused payment again. */
  readonly refs: { readonly fields: JocaPayFields; readonly submit: string };
  readonly nonce: string;
  readonly estado:
    | "aberto"
    | "pausado"
    | "aprovado"
    | "a-entrar"
    | "submetido"
    | "incerto"
    | "falhou"
    | "recusado"
    | "expirou"
    | "recusado-limites";
  readonly noticeId: string | null;
  readonly criadoEm: string;
  readonly expiraEm: string;
  readonly decididoPor?: string;
  readonly detalhe?: string;
}

export interface AprovadorConhecido {
  readonly id: string;
  readonly label: string;
  readonly platform: "desktop" | "android" | "ios";
  readonly publicKeyJwk: P256PublicJwk;
}

export interface CofreDaqui {
  readonly cofreId: string;
  /** The move that brought it; null when it did not come from another machine. */
  readonly chegada: string | null;
}

export const mesmoCofre = (a: CofreDaqui | null, b: CofreDaqui | null): boolean =>
  a !== null && a.cofreId === b?.cofreId && a.chegada === b.chegada;

/** `solta`: this machine cannot reach the vault's any more because they are no longer linked. */
export type CasaAgora =
  | { readonly estado: "pronta" }
  | { readonly estado: "fechada" }
  | { readonly estado: "desligada" | "solta"; readonly nome: string };

export class JocaCofre extends Context.Service<
  JocaCofre,
  {
    readonly estado: Effect.Effect<JocaVaultStatus>;
    readonly definirHost: (
      host: EnvironmentId | null,
    ) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    readonly definirCasa: (
      host: EnvironmentId | null,
    ) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    /** Here when this machine keeps the vault, over the link otherwise. Never fails. */
    readonly executar: (pedido: JocaCofreDesktopPedido) => Effect.Effect<JocaCofreDesktopResposta>;
    /** Whether the vault can be used now, here or on its machine. It asks that machine. */
    readonly casa: Effect.Effect<CasaAgora>;
    readonly cartoes: Effect.Effect<ReadonlyArray<JocaVaultCard>, JocaVaultError>;
    readonly juntarCartao: (
      input: JocaVaultCardAddInput,
    ) => Effect.Effect<JocaVaultCard, JocaVaultError>;
    readonly mudarCartao: (
      input: JocaVaultCardUpdateInput,
    ) => Effect.Effect<JocaVaultCard, JocaVaultError>;
    readonly tirarCartao: (input: JocaVaultCardRemoveInput) => Effect.Effect<void, JocaVaultError>;
    /** Only JocaPagamentos. */
    readonly cartaoParaEntrar: (
      id: string,
      rev: number,
    ) => Effect.Effect<CartaoGuardado, JocaVaultError>;
    readonly aprovadores: Effect.Effect<ReadonlyArray<AprovadorConhecido>>;
    readonly inscrever: (
      input: JocaApproverEnrollInput,
    ) => Effect.Effect<JocaApproverEnrollResult, JocaVaultError>;
    readonly lerInscricao: (
      enrollmentId: string,
    ) => Effect.Effect<JocaApproverEnrollmentView, JocaVaultError>;
    readonly decidirInscricao: (
      input: JocaApproverDecideInput,
    ) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    readonly tirarAprovador: (id: string) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    /** Expires enrollments nobody decided (15 min). */
    readonly varrerInscricoes: Effect.Effect<void>;
    /** Synchronous, in memory. */
    readonly contemCartaoGuardado: (texto: string) => boolean;
    /** Only JocaPagamentos: the card's revision when a payment is asked. */
    readonly revDoCartao: (id: string) => Effect.Effect<number, JocaVaultError>;
    /**
     * Only `joca_vault_peer`: what another machine needs before it asks. `comCofre` adds the vault's
     * pair key, creates the empty vault on first use and fails where there is no vault.
     */
    readonly cumprimentar: (comCofre: boolean) => Effect.Effect<
      {
        readonly session: string;
        readonly now: number;
        readonly publicKey?: string;
        readonly vaultId?: string;
        readonly movedTo?: EnvironmentId;
      },
      JocaVaultError
    >;
    /** Only `joca_vault_peer`: who signed a request to this machine, and what they ask. Used once. */
    readonly abrirPedido: (
      pedido: { readonly envelope: string } | { readonly signed: string },
      este: EnvironmentId,
    ) => Effect.Effect<PedidoAssinado | "renovar" | "recusado">;
    /** Only `joca_vault_peer`: `executar` for the machine with that key. */
    readonly executarDeFora: (
      pedido: JocaCofreDesktopPedido,
      quem: string,
    ) => Effect.Effect<JocaCofreDesktopResposta, JocaVaultError>;
    /** This machine's own key fingerprint (`pedidos.ts`). */
    readonly impressao: Effect.Effect<string, JocaVaultError>;
    /** What a device signs, after biometrics, to prove it is the owner. */
    readonly pedirProva: (
      input: JocaVaultChallengeInput,
    ) => Effect.Effect<JocaVaultChallenge, JocaVaultError>;
    readonly exigirProva: (
      prova: JocaVaultProof | undefined,
      acao: JocaVaultProofAction,
      alvo: string,
    ) => Effect.Effect<void, JocaVaultError>;
    readonly comecarRecuperacao: (
      input: JocaRecoveryStartInput,
    ) => Effect.Effect<JocaRecoveryPhrase, JocaVaultError>;
    readonly confirmarRecuperacao: (
      input: JocaRecoveryConfirmInput,
    ) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    readonly mudar: (input: JocaVaultMoveInput) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    readonly cancelarMudanca: (
      input: JocaVaultMoveCancelInput,
    ) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    /** The owner says which move to expect here. */
    readonly esperarMudanca: (
      input: JocaVaultMoveExpectInput,
    ) => Effect.Effect<JocaVaultMoveExpected, JocaVaultError>;
    /** Only `joca_vault_peer`: the other end of `mudar`. `quem`: the key that signed it. */
    readonly receberMudanca: (
      pedido: PedidoDeMudanca,
      quem: string,
    ) => Effect.Effect<RespostaDeMudanca, JocaVaultError>;
    /** Settles a move whose answer was lost, and drops arrivals nobody activated. */
    readonly varrerMudancas: Effect.Effect<void>;
    /** Every minute: links removed, and now and then the other machines. It asks them, so it is slow. */
    readonly varrerMaquinas: Effect.Effect<void>;
    /** Those devices, by name, can no longer enter this machine. */
    readonly acessoRetirado: (nomes: ReadonlyArray<string>) => Effect.Effect<void>;
    readonly marcarTroca: (
      input: JocaVaultChangeMarkInput,
    ) => Effect.Effect<JocaVaultStatus, JocaVaultError>;
    readonly itens: Effect.Effect<JocaVaultItemsList, JocaVaultError>;
    readonly guardarItem: (
      input: JocaVaultItemSaveInput,
    ) => Effect.Effect<JocaVaultItemsList, JocaVaultError>;
    readonly apagarItem: (id: string) => Effect.Effect<JocaVaultItemsList, JocaVaultError>;
    readonly mostrarItem: (
      input: JocaVaultItemRevealInput,
    ) => Effect.Effect<JocaVaultItemRevealed, JocaVaultError>;
    /** Only `joca_vault_fill`: the values, for the page and never for the agent. */
    readonly itemParaPreencher: (
      pedido: Omit<Extract<JocaCofreDesktopPedido, { readonly op: "itemParaPreencher" }>, "op">,
    ) => Effect.Effect<ItemParaPreencher>;
    /**
     * For server code that calls a service with a saved API key: `uso` gets it, and only for an address
     * on the item's list. The caller gets what `uso` answers, or why it failed, without the key.
     */
    readonly usarChave: <A extends Schema.Json, E, R>(
      pedido: { readonly nome: string; readonly origin: string },
      uso: (chave: Redacted.Redacted<string>) => Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, JocaVaultError, R>;
    /** What a file or a copy put aside would bring in. Only the owner: no agent reaches it. */
    readonly planearImportacao: (
      input: JocaVaultImportPlanInput,
    ) => Effect.Effect<JocaVaultImportPlan, JocaVaultError>;
    /** All of it, written once, or nothing. */
    readonly importar: (
      input: JocaVaultImportApplyInput,
    ) => Effect.Effect<JocaVaultImportResult, JocaVaultError>;
    /** The vaults kept aside on this machine. */
    readonly postosDeLado: Effect.Effect<JocaVaultAsideList, JocaVaultError>;
    readonly versoes: Effect.Effect<JocaVaultVersionsList, JocaVaultError>;
    readonly verVersao: (
      input: JocaVaultVersionRevealInput,
    ) => Effect.Effect<JocaVaultItemRevealed, JocaVaultError>;
    readonly reporVersao: (
      input: JocaVaultVersionInput,
    ) => Effect.Effect<JocaVaultVersionsList, JocaVaultError>;
    /** The vault as a section of the backup. */
    readonly seccaoDeCopia: SeccaoDeCopia;
    /** Only `joca_vault_peer`: backups other machines keep here. `quem`: the key that signed it. */
    readonly copiaRecebida: (pedido: PedidoDeCopia, quem: string) => Effect.Effect<RespostaDeCopia>;
    /** Only the backups: the same, on another machine. Null when it does not answer. */
    readonly pedirCopia: (
      environmentId: EnvironmentId,
      pedido: PedidoDeCopia,
    ) => Effect.Effect<RespostaDeCopia | null>;
    /** Only the backups: the vault this machine keeps. Null when it keeps none. */
    readonly cofreDaqui: Effect.Effect<CofreDaqui | null>;
    /**
     * Only the backups: that vault now has a backup made here. The machines it came from ask before
     * they remove theirs.
     */
    readonly anotarCopia: (copia: CofreDaqui) => Effect.Effect<void>;
  }
  // oxlint-disable-next-line effecttsgo/deterministic-keys -- o id é o literal do contrato COFRE-SRV.
>()("t3/joca/cofre/JocaCofre") {}

export class JocaPagamentos extends Context.Service<
  JocaPagamentos,
  {
    /** Never fails: an error is `{ status: "refused", reason }`. */
    readonly pedir: (
      input: JocaPayInput & { readonly threadId: ThreadId },
    ) => Effect.Effect<JocaPayResult>;
    readonly ler: (paymentId: string) => Effect.Effect<JocaPaymentView, JocaVaultError>;
    readonly decidir: (
      input: JocaPaymentDecideInput,
    ) => Effect.Effect<JocaPaymentView, JocaVaultError>;
    readonly esperarBanco: (input: {
      readonly paymentId: string;
      readonly threadId: ThreadId;
    }) => Effect.Effect<JocaPayResult>;
    readonly retomar: (pausa: PagamentoEmPausa) => Effect.Effect<void>;
    /** Expires (15 min) and prunes. */
    readonly varrer: Effect.Effect<void>;
    /** a-entrar → incerto; aprovado → falhou. */
    readonly arrancar: Effect.Effect<void>;
  }
  // oxlint-disable-next-line effecttsgo/deterministic-keys -- o id é o literal do contrato COFRE-SRV.
>()("t3/joca/cofre/JocaPagamentos") {}
