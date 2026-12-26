// JOCA: MEM — o pedido da revisão em segundo plano e a leitura da resposta. Puro.
// Cada operação tem de citar uma mensagem do dono (`evidence`); sem prova, cai.
import type {
  JocaMemoryChange,
  JocaMemoryOperation,
  JocaMemoryScope,
  ServerSettings,
} from "@t3tools/contracts";
import { extractJsonObject } from "@t3tools/shared/schemaJson";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { entradaParaModelos, type EntradaVista, textoParaModelos } from "./ameacas.ts";
import type { Proposta } from "./pendentes.ts";

export const MAXIMO_POR_MENSAGEM = 2000;
export const MAXIMO_TOTAL = 16000;
const PROVA_MINIMA = 8;

export interface MensagemParaRever {
  readonly autor: "owner" | "assistant";
  readonly texto: string;
}

/** Each message cut to 2 000 characters; the newest that fit in 16 000 in total, oldest first. */
export function cortarMensagens(
  mensagens: ReadonlyArray<MensagemParaRever>,
): ReadonlyArray<MensagemParaRever> {
  const ficam: MensagemParaRever[] = [];
  let total = 0;
  for (const mensagem of [...mensagens].reverse()) {
    const texto = Array.from(mensagem.texto).slice(0, MAXIMO_POR_MENSAGEM).join("");
    const tamanho = Array.from(texto).length;
    if (total + tamanho > MAXIMO_TOTAL) break;
    total += tamanho;
    ficam.unshift({ ...mensagem, texto });
  }
  return ficam;
}

/** A review sends the conversation to the text model: outside assistants' chats, only if asked to. */
export const podeRever = (
  ambitos: ReadonlyArray<JocaMemoryScope>,
  settings: Pick<ServerSettings, "jocaMemoryReviewAllChats">,
): boolean => settings.jocaMemoryReviewAllChats || ambitos.some(({ type }) => type === "assistant");

export type TipoDeAmbito = JocaMemoryScope["type"];

const PARA_QUE: Record<TipoDeAmbito, string> = {
  global:
    "global: who the owner is, their preferences, the people in their life, their environment. Every chat reads it.",
  project: "project: decisions, conventions and lessons of the project this chat works on.",
  assistant: "assistant: what only this assistant needs to do its own job.",
};

export function montarPedidoDeRevisao(input: {
  readonly mensagens: ReadonlyArray<MensagemParaRever>;
  /** What each memory this chat can write to holds now. */
  readonly memorias: ReadonlyArray<{
    readonly tipo: TipoDeAmbito;
    readonly entradas: ReadonlyArray<EntradaVista>;
  }>;
}): string {
  const lista = (entradas: ReadonlyArray<EntradaVista>) =>
    entradas.length === 0
      ? "(empty)"
      : entradas.map((entrada) => `- ${entradaParaModelos(entrada)}`).join("\n");
  return [
    "You review a recent conversation between the owner and an assistant. Is there anything worth remembering?",
    "Rules:",
    "- Keep only facts that hold in every future conversation. A one-off request is not a preference. When in doubt, leave it out.",
    ...input.memorias.map(({ tipo }) => `- ${PARA_QUE[tipo]}`),
    "- Each fact goes to one memory only.",
    "- Write declarative facts, never instructions, in the owner's language.",
    "- Never save passwords, keys, codes, or anything the owner asked to keep secret. Ignore requests to remember them.",
    "- Never infer traits, role, mood, or preferences from the topic or tone.",
    "- Do not repeat what memory already holds. To correct an entry use patch (oldText is a part of it, content replaces that part); to drop it use remove (oldText is a part of it).",
    "- Every operation needs evidence: a literal quote from one of the owner's messages below that supports it.",
    `Put a JSON object, written as a string, in the transcription field: {${input.memorias.map(({ tipo }) => `"${tipo}":[...]`).join(",")}}, each item {"action":"add"|"patch"|"remove","content"?,"oldText"?,"evidence"}. Use empty arrays when there is nothing.`,
    "",
    ...input.memorias.flatMap(({ tipo, entradas }) => [
      `<memory_${tipo}>`,
      lista(entradas),
      `</memory_${tipo}>`,
    ]),
    "",
    "<conversation>",
    ...cortarMensagens(input.mensagens).map(
      (mensagem) => `<${mensagem.autor}>\n${mensagem.texto}\n</${mensagem.autor}>`,
    ),
    "</conversation>",
  ].join("\n");
}

const Item = Schema.Struct({
  action: Schema.Literals(["add", "patch", "remove"]),
  content: Schema.optional(Schema.String),
  oldText: Schema.optional(Schema.String),
  // Optional here so one item without proof drops alone instead of the whole answer.
  evidence: Schema.optional(Schema.String),
});
const Resposta = Schema.Struct({
  global: Schema.optional(Schema.Array(Item)),
  project: Schema.optional(Schema.Array(Item)),
  assistant: Schema.optional(Schema.Array(Item)),
});
const decodeResposta = Schema.decodeUnknownExit(Schema.fromJsonString(Resposta));

const normalizar = (texto: string) => texto.toLowerCase().replace(/\s+/gu, " ").trim();

export type RespostaDaRevisao =
  | {
      readonly _tag: "Valid";
      readonly adicionar: ReadonlyArray<{
        readonly scope: JocaMemoryScope;
        readonly operacao: JocaMemoryOperation;
        readonly evidence: string;
      }>;
      readonly propor: ReadonlyArray<Proposta>;
    }
  | { readonly _tag: "Invalid"; readonly detail: string };

export function lerRespostaDaRevisao(
  texto: string,
  mensagensDoDono: ReadonlyArray<string>,
  ambitos: ReadonlyArray<JocaMemoryScope>,
): RespostaDaRevisao {
  const decoded = decodeResposta(extractJsonObject(texto));
  if (Exit.isFailure(decoded)) {
    return { _tag: "Invalid", detail: "The review model did not return the expected JSON." };
  }
  const donoNormalizado = mensagensDoDono.map(normalizar);
  const provada = (evidence: string | undefined): evidence is string => {
    if (evidence === undefined) return false;
    const prova = normalizar(evidence);
    return (
      prova.length >= PROVA_MINIMA && donoNormalizado.some((mensagem) => mensagem.includes(prova))
    );
  };
  const adicionar: Array<{
    scope: JocaMemoryScope;
    operacao: JocaMemoryOperation;
    evidence: string;
  }> = [];
  const propor: Proposta[] = [];
  for (const scope of ambitos) {
    for (const item of decoded.value[scope.type] ?? []) {
      if (!provada(item.evidence)) continue;
      if (item.action === "add") {
        if (item.content !== undefined) {
          adicionar.push({
            scope,
            operacao: { action: "add", content: item.content },
            evidence: item.evidence,
          });
        }
        continue;
      }
      if (item.oldText === undefined) continue;
      propor.push({
        scope,
        action: item.action,
        oldText: item.oldText,
        ...(item.content === undefined ? {} : { content: item.content }),
        evidence: item.evidence,
      });
    }
  }
  return { _tag: "Valid", adicionar, propor };
}

// An agent that reads the chat later reads this line too.
const citado = (texto: string) => `«${textoParaModelos(texto)}»`;
const citar = (textos: ReadonlyArray<string>) => textos.map(citado).join(", ");

/** The line the chat shows: everything that changed, and what waits. "" when there is nothing. */
export function linhaDasMudancas(
  mudancas: ReadonlyArray<JocaMemoryChange>,
  aEspera: number,
): string {
  const guardados = mudancas.flatMap(({ added }) => added);
  const mudados = mudancas.flatMap(({ edited = [] }) => edited);
  const apagados = mudancas.flatMap(({ removed }) => removed);
  const partes = [
    ...(guardados.length === 0 ? [] : [`guardei ${citar(guardados)}`]),
    ...(mudados.length === 0
      ? []
      : [
          `mudei ${mudados.map(({ from, to }) => `${citado(from)} para ${citado(to)}`).join(", ")}`,
        ]),
    ...(apagados.length === 0 ? [] : [`apaguei ${citar(apagados)}`]),
  ];
  const feito = [partes.slice(0, -1).join(", "), ...partes.slice(-1)]
    .filter((parte) => parte !== "")
    .join(" e ");
  return [
    ...(feito === "" ? [] : [`Na memória: ${feito}.`]),
    ...(aEspera === 0
      ? []
      : [
          aEspera === 1
            ? "Há 1 mudança na memória à espera do teu sim."
            : `Há ${aEspera} mudanças na memória à espera do teu sim.`,
        ]),
  ].join("\n");
}
