// JOCA: JOCA-CHEFE — o JOCA como chefe de gabinete: os trabalhadores que lançou, a vigia deles e os
// resumos pedidos. Vivem em <stateDir>/joca-chefe/trabalhadores.json (fora da pasta do JOCA).
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const JOCA_CHEFE_DIR = "joca-chefe";
export const JOCA_CHEFE_FICHEIRO = "trabalhadores.json";
export const JOCA_CHEFE_MAX = 50;
// JOCA: JOCA-V2 — um trabalhador acabado sai ao fim de 24 h; um ativo sem novidades, ao fim de 72 h.
const JOCA_CHEFE_VALIDADE_CONCLUIDO_MS = 24 * 3_600_000;
const JOCA_CHEFE_VALIDADE_MS = 72 * 3_600_000;
/** How long a worker stays in the list, by the watch's last state for it. */
export const validadeDoTrabalhador = (estado: unknown): number =>
  estado === "acabou" ? JOCA_CHEFE_VALIDADE_CONCLUIDO_MS : JOCA_CHEFE_VALIDADE_MS;
export const JOCA_CHEFE_VARREDURA = "2 minutes";
export const JOCA_CHEFE_PARADO_MIN = 30;
/** Per worker, in 24 h. */
export const JOCA_CHEFE_RESUMOS_POR_TRABALHADOR = 3;
export const JOCA_CHEFE_RESUMOS_POR_HORA = 10;
export const JOCA_CHEFE_RESUMO_ESPERA_MS = 3_600_000;
export const JOCA_CHEFE_PREFIXO_RESUMO = "joca-chefe:resumo:";
export const JOCA_CHEFE_PEDIDOS_MAX = 20;

export const Trabalhador = Schema.Struct({
  /** `${environmentId ?? "local"}:${threadId}`, as the watch's `chaveDe`. */
  chave: Schema.String,
  /** Null = the machine JOCA lives on. */
  environmentId: Schema.NullOr(EnvironmentId),
  maquina: Schema.NullOr(Schema.String),
  threadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  titulo: Schema.String,
  tarefa: Schema.String,
  modelo: Schema.NullOr(Schema.String),
  jocaThreadId: ThreadId,
  lancadoEm: Schema.String,
  atualizadoEm: Schema.String,
  /** When a summary was asked for, last 24 h only. */
  resumos: Schema.Array(Schema.String),
});
export type Trabalhador = typeof Trabalhador.Type;

export type TrabalhadorNovo = Omit<Trabalhador, "chave" | "resumos" | "atualizadoEm">;

export const PedidoDeResumo = Schema.Struct({
  messageId: Schema.String,
  chave: Schema.String,
  titulo: Schema.String,
  environmentId: Schema.NullOr(EnvironmentId),
  threadId: ThreadId,
  enviadoEm: Schema.String,
});
export type PedidoDeResumo = typeof PedidoDeResumo.Type;

export const FicheiroDoChefe = Schema.Struct({
  versao: Schema.Literal(1),
  trabalhadores: Schema.Array(Trabalhador),
  /** The watch's state (`EstadoDaVigia`), never null once a worker exists. */
  vigia: Schema.Unknown,
  resumosPedidos: Schema.Array(PedidoDeResumo),
});
export type FicheiroDoChefe = typeof FicheiroDoChefe.Type;

export const VIGIA_VAZIA = { versao: 1, fios: {}, acabados: [], semLigacao: [] } as const;

export const ficheiroVazio = (): FicheiroDoChefe => ({
  versao: 1,
  trabalhadores: [],
  vigia: VIGIA_VAZIA,
  resumosPedidos: [],
});

export const chaveDoTrabalhador = (t: {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId;
}): string => `${t.environmentId ?? "local"}:${t.threadId}`;
