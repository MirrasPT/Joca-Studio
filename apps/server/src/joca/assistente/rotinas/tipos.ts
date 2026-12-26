// JOCA: ROT — tipos internos das rotinas do JOCA, partilhados pelas frentes 1 e 2.
import {
  IsoDateTime,
  JocaRoutineCheck,
  JocaRoutineDelivery,
  JocaRoutinePreset,
  JocaRoutineStopWhen,
  ScheduledTaskId,
  type JocaNotice,
  type ProjectId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

export const JOCA_SECRET_NAMES = {
  jev: "joca-decisao-jev",
  openai: "joca-decisao-openai",
  gemini: "joca-decisao-gemini",
  email: "joca-email",
  calendar: "joca-agenda",
  firebase: "joca-firebase",
} as const;
export const JOCA_ROUTINE_STATE_MAX_BYTES = 16_384;
export const JOCA_NOTICE_EXPIRY_MS = 24 * 60 * 60 * 1000;
export const JOCA_NADA = "[NADA]";
export const JOCA_TEXTO_CONTINUA = "continua";
/** JOCA-V2: the id of a routine's event message in JOCA's chat (and of the run it starts). */
export const JOCA_ROTINAS_PREFIXO_EVENTO = "joca-rotinas:evento:";
/** JOCA-V2: how many delivered item ids a routine remembers, newest first. */
export const JOCA_ROTINAS_ENTREGUES_MAX = 200;

// JOCA: TAREFAS — a check this version does not know is kept exactly as written and never run: the
// routine shows as needing a connection, and an update or a seed can bring it back.
const PorLigar = Schema.Struct({ kind: Schema.Literal("unconnected"), original: Schema.Unknown });
const Verificacao = Schema.Union([JocaRoutineCheck, PorLigar]);
const TIPOS_DESTA_VERSAO: ReadonlySet<unknown> = new Set(
  JocaRoutineCheck.members.map((membro) => membro.fields.kind.literal),
);
const VerificacaoGuardada = Schema.Unknown.pipe(
  Schema.decodeTo(
    Verificacao,
    SchemaTransformation.transform({
      decode: (lido) =>
        Predicate.isObject(lido) &&
        typeof lido.kind === "string" &&
        !TIPOS_DESTA_VERSAO.has(lido.kind)
          ? { kind: "unconnected" as const, original: lido }
          : (lido as typeof Verificacao.Encoded),
      encode: (escrever) => (escrever.kind === "unconnected" ? escrever.original : escrever),
    }),
  ),
);

export const RotinaGuardada = Schema.Struct({
  versao: Schema.Literal(1),
  id: ScheduledTaskId,
  // JOCA: TAREFAS — a name, not the wire literals: one this version does not have is kept.
  preset: Schema.NullOr(Schema.String),
  check: VerificacaoGuardada,
  stopWhen: Schema.NullOr(JocaRoutineStopWhen),
  maxPerHour: Schema.Int,
  confirmedAt: IsoDateTime,
  estado: Schema.NullOr(Schema.Unknown),
  disparos: Schema.Array(IsoDateTime),
  totalDisparos: Schema.Int,
  parada: Schema.Boolean,
  ultimo: Schema.NullOr(
    Schema.Struct({
      em: IsoDateTime,
      camada: Schema.Literals(["check", "decision", "joca"]),
      resumo: Schema.String,
    }),
  ),
  bloqueio: Schema.NullOr(Schema.Literals(["missing-credential"])),
  /** JOCA-V2. Missing in files from before: `jocaRoutineDeliveryDefault(check.kind)`. */
  delivery: Schema.optional(JocaRoutineDelivery),
  /** The bot's run whose result was last handed over, so a restart neither repeats nor loses it. */
  ultimaEntrega: Schema.optional(Schema.String),
  /** JOCA-V2: ids of the items already brought to JOCA's chat, so none comes twice. */
  entregues: Schema.optional(Schema.Array(Schema.String)),
  // JOCA: TAREFAS — the person was told it can't run without a connection; told once.
  avisoSemLigacao: Schema.optional(Schema.Boolean),
});
export type RotinaGuardada = typeof RotinaGuardada.Type;

// JOCA: TAREFAS
const ePresetDestaVersao = Schema.is(JocaRoutinePreset);
export const presetConhecido = (preset: string | null): JocaRoutinePreset | null =>
  ePresetDestaVersao(preset) ? preset : null;

export type FonteDeDecisao = "jev" | "openai" | "gemini" | "plano";

export interface PedidoDeDecisao {
  /** The routine this decision is for, which is charged for it. */
  readonly routineId?: ScheduledTaskId | undefined;
  readonly estado: string;
  readonly perguntas: Readonly<
    Record<string, { readonly pergunta: string; readonly opcoes: Readonly<Record<string, string>> }>
  >;
}

export type RespostaDeDecisao =
  | {
      readonly _tag: "Ok";
      readonly respostas: Readonly<Record<string, string>>;
      readonly fonte: FonteDeDecisao;
    }
  // `detalhe` never carries a secret.
  | { readonly _tag: "Falhou"; readonly detalhe: string; readonly fonte: FonteDeDecisao };

export type DecisaoDaPorta =
  | { readonly _tag: "Seguir"; readonly soLe?: boolean }
  // `falhou`, in words for the person: the check could not look, so the work was not done.
  | {
      readonly _tag: "Saltar";
      readonly motivo: string;
      readonly falhou?: string;
      /** Not now: ends when the assistant does, and the run is tried again then. */
      readonly espera?: Effect.Effect<void>;
      readonly soLe?: boolean;
    }
  // `soLe`: this run asks before it changes anything, whatever the task has saved.
  | { readonly _tag: "Enviar"; readonly prompt: string; readonly soLe?: boolean };

/** Never fails. */
export type PortaDasRotinas = (
  task: ScheduledTask,
  trigger: "scheduled" | "manual" | "webhook",
) => Effect.Effect<DecisaoDaPorta>;

export type AvisoNovo = Omit<JocaNotice, "id" | "status" | "createdAt" | "quiet"> & {
  /** All of a rule's request, when `body` may hide or cut some: kept apart, never in the notice. */
  readonly inteiro?: { readonly text: string; readonly masked: boolean };
  readonly ignorarSilencio?: boolean;
  /** Stays in the bell: no ring and no push, whatever the hour. */
  readonly soNoSino?: boolean;
  /** Names the event. While its notice is still open, the same event does not make another. */
  readonly chave?: string;
};

/** Closed on purpose: there is no "approve" nor "answer". */
export type AcaoDaVigia = {
  readonly tipo: "continuar";
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly motivo: "falha-de-rede" | "interrompido";
};

/**
 * JOCA-V2: one new thing a check found. `id` is stable for the same thing (email UID, task
 * id, webhook item id) and decides what was already brought to JOCA's chat.
 */
export interface ItemNovo {
  readonly id: string;
  readonly de?: string;
  readonly assunto?: string;
  readonly resumo: string;
}

/** JOCA-V2: what layers a and b found worth the owner's attention, before choosing where it goes. */
export interface Novidade {
  /** For the owner: «Email», the task service, the routine's name… */
  readonly fonte: string;
  readonly itens: ReadonlyArray<ItemNovo>;
}

export interface EntradaDaPorta {
  readonly rotina: {
    readonly id: ScheduledTaskId;
    readonly nome: string;
    readonly instrucoes: string;
    readonly check: JocaRoutineCheck;
    readonly stopWhen: JocaRoutineStopWhen | null;
    readonly maxPerHour: number;
    readonly preset: JocaRoutinePreset | null;
    readonly scheduleType: "interval" | "fixed_time" | "once";
    readonly confirmedAt: string;
  };
  readonly estado: unknown | null;
  readonly disparosUltimaHora: number;
  readonly totalDisparos: number;
  readonly jocaOcupado: boolean;
  readonly jocaProjectId: ProjectId;
  readonly agora: Date;
  readonly fuso: string;
  /** Only for the morning preset. */
  readonly manha: {
    readonly estadoEmail: unknown | null;
    readonly estadoTrabalhadores: unknown | null;
    readonly avisosDaNoite: ReadonlyArray<JocaNotice>;
    readonly preferencias: string | null;
  } | null;
}

export interface ResultadoDaPorta {
  readonly decisao: Exclude<DecisaoDaPorta, { _tag: "Seguir" }>;
  /** undefined = keep the previous one. */
  readonly estado: unknown | null | undefined;
  /** Reached layer b or c: counts for the hourly limit and for maxFires. */
  readonly disparou: boolean;
  readonly avisos: ReadonlyArray<AvisoNovo>;
  /** JOCA-V2: the same news as `avisos`, for JOCA's chat; the engine picks by `delivery`. */
  readonly novidade: Novidade | null;
  readonly acoes: ReadonlyArray<AcaoDaVigia>;
  readonly parar: { readonly motivo: string } | null;
  readonly ultimo: { readonly camada: "check" | "decision" | "joca"; readonly resumo: string };
  readonly bloqueio: "missing-credential" | null;
}

export interface PedidoAoVerificador {
  readonly nome: string;
  readonly instrucoes: string;
  readonly confirmadaEm: string;
  /** The assistant's own folder, whose name can read as a phone number. */
  readonly pasta?: string;
  readonly acao: { readonly tipo: string; readonly descricao: string; readonly app?: string };
}

export type VeredictoDoVerificador =
  | { readonly _tag: "Travar"; readonly motivo: string }
  | { readonly _tag: "PedirAoDono" };
