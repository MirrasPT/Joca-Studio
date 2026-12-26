// JOCA: JOCA-CHEFE — de um `t3_thread_launch`/`t3_thread_send` bem-sucedido do chat do JOCA ao
// trabalhador a registar. Puro: só lê os argumentos e o resultado da ferramenta.
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { limparSegredos } from "../reg/segredos.ts";
import type { ChamadaObservada } from "./registo.ts";
import type { TrabalhadorNovo } from "./tipos.ts";

const TAREFA_MAX = 200;
const TITULO_MAX = 120;

const Resultado = Schema.Struct({
  threadId: ThreadId,
  projectId: Schema.optional(ProjectId),
  modelSelection: Schema.optional(Schema.Struct({ model: Schema.String })),
});
const Argumentos = Schema.Struct({
  environmentId: Schema.optional(EnvironmentId),
  as: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});
const decodificarResultado = Schema.decodeUnknownOption(Resultado);
const decodificarArgumentos = Schema.decodeUnknownOption(Argumentos);

const cortar = (texto: string, max: number) =>
  texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;

/** At the `/mcp` layer a tool answers with a `CallToolResult`; its data is in `structuredContent`. */
const dadosDoResultado = (resultado: unknown): unknown => {
  if (typeof resultado !== "object" || resultado === null) return resultado;
  if ((resultado as { isError?: unknown }).isError === true) return null;
  return "structuredContent" in resultado
    ? (resultado as { structuredContent: unknown }).structuredContent
    : resultado;
};

export function trabalhadorDaChamada(
  chamada: ChamadaObservada,
  agora: string,
): TrabalhadorNovo | null {
  const resultado = decodificarResultado(dadosDoResultado(chamada.resultado));
  if (Option.isNone(resultado)) return null;
  const argumentos = Option.getOrUndefined(decodificarArgumentos(chamada.argumentos));
  const environmentId =
    argumentos?.environmentId === undefined || argumentos.environmentId === chamada.ambienteLocal
      ? null
      : argumentos.environmentId;
  const lancamento = chamada.ferramenta === "t3_thread_launch";
  // Anything else it launches is a bot, which JocaBotsMotor follows.
  if (lancamento && argumentos?.as !== "chat") return null;
  return {
    environmentId,
    maquina: null,
    threadId: resultado.value.threadId,
    projectId: lancamento ? (resultado.value.projectId ?? null) : null,
    titulo: lancamento ? cortar(argumentos?.title ?? "", TITULO_MAX) : "",
    tarefa: cortar(limparSegredos(argumentos?.message ?? ""), TAREFA_MAX),
    modelo: lancamento ? (resultado.value.modelSelection?.model ?? null) : null,
    jocaThreadId: chamada.jocaThreadId,
    lancadoEm: agora,
  };
}
