// JOCA: ROT — o resumo da manhã: agenda, emails que precisam do dono, trabalhadores parados, o que
// acabou de noite e os avisos que o silêncio guardou. Só os pontos de email e da noite passam pelo
// modelo de decisão, e só quando há preferências (👍/👎) para filtrar.
import type { JocaNoticePoint, ScheduledTaskId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { ModeloDeDecisao } from "../decisao/ModeloDeDecisao.ts";
import type { AvisoNovo, EntradaDaPorta } from "../tipos.ts";
import { type EventoDeHoje, lerAgenda } from "./agenda.ts";
import { lerEstadoDoEmail } from "./email.ts";
import type { ContextoDaVerificacao, ResultadoDaVerificacao } from "./index.ts";
import { lerEstadoDaVigia } from "./trabalhadores.ts";

const NOITE_MS = 12 * 3_600_000;
const DIA_MS = 24 * 3_600_000;

type Categoria = JocaNoticePoint["category"];

export function pontosDoResumo(input: {
  readonly agenda: ReadonlyArray<EventoDeHoje> | null;
  readonly manha: EntradaDaPorta["manha"];
  readonly agora: Date;
}): ReadonlyArray<JocaNoticePoint> {
  const agora = input.agora.getTime();
  const textos: Array<readonly [Categoria, string]> = [];
  if (input.agenda === null) textos.push(["agenda", "Agenda: sem ligação"]);
  else if (input.agenda.length === 0) textos.push(["agenda", "Agenda: nada marcado para hoje"]);
  else {
    for (const evento of input.agenda) {
      textos.push(["agenda", `${evento.hora ?? "Todo o dia"} ${evento.titulo}`]);
    }
  }
  for (const email of lerEstadoDoEmail(input.manha?.estadoEmail)?.precisam ?? []) {
    if (agora - Date.parse(email.em) < DIA_MS) {
      textos.push(["email", `Email de ${email.de}: ${email.assunto}`]);
    }
  }
  const vigia = lerEstadoDaVigia(input.manha?.estadoTrabalhadores);
  for (const fio of Object.values(vigia?.fios ?? {})) {
    if (fio.estado === "espera") textos.push(["workers", `À espera de ti: ${fio.titulo}`]);
    else if (fio.estado === "erro") textos.push(["workers", `Erro em ${fio.titulo}`]);
    else if (fio.estado === "parado") textos.push(["workers", `Parado: ${fio.titulo}`]);
  }
  for (const acabado of vigia?.acabados ?? []) {
    if (agora - Date.parse(acabado.em) < NOITE_MS) {
      const maquina = acabado.maquina === null ? "" : ` (${acabado.maquina})`;
      textos.push(["night", `Acabou: ${acabado.titulo}${maquina}`]);
    }
  }
  for (const aviso of input.manha?.avisosDaNoite ?? []) {
    textos.push(["notices", aviso.title]);
  }
  return textos.map(([category, text], indice) => ({
    id: `${category}-${indice + 1}`,
    category,
    text: text.slice(0, 300),
    vote: null,
  }));
}

const FILTRADAS: ReadonlySet<Categoria> = new Set(["email", "night"]);

/** Hides the email and night points the owner's votes say do not interest them; a failure hides none. */
export const filtrarPontos = Effect.fn("filtrarPontos")(function* (
  pontos: ReadonlyArray<JocaNoticePoint>,
  preferencias: string | null,
) {
  const candidatos = pontos.filter((ponto) => FILTRADAS.has(ponto.category));
  if (preferencias === null || candidatos.length === 0) return pontos;
  const modelo = yield* ModeloDeDecisao;
  const resposta = yield* modelo.decidir({
    estado: [
      `Owner's preferences: ${preferencias}`,
      "Points:",
      ...candidatos.map((ponto) => `${ponto.id}: ${ponto.text}`),
    ].join("\n"),
    perguntas: Object.fromEntries(
      candidatos.map((ponto) => [
        ponto.id,
        {
          pergunta: `Should the morning summary show point ${ponto.id}?`,
          opcoes: {
            mostrar: "Show it: it may interest the owner.",
            esconder: "Hide it: the preferences say this kind of point does not interest them.",
          },
        },
      ]),
    ),
  });
  if (resposta._tag === "Falhou") return pontos;
  return pontos.filter((ponto) => resposta.respostas[ponto.id] !== "esconder");
});

export function avisoDoResumo(
  pontos: ReadonlyArray<JocaNoticePoint>,
  rotina: { readonly id: ScheduledTaskId; readonly nome: string },
): AvisoNovo {
  return {
    kind: "done",
    urgent: false,
    ignorarSilencio: true,
    source: { type: "routine", routineId: rotina.id, routineName: rotina.nome },
    title: "Resumo da manhã",
    body:
      pontos.length === 0
        ? "Sem novidades."
        : pontos
            .map((ponto) => `• ${ponto.text}`)
            .join("\n")
            .slice(0, 1200),
    points: pontos,
  };
}

/** Layer a: gathers the points, no model. */
export const verificarManha = (ctx: ContextoDaVerificacao) =>
  lerAgenda(ctx.agora, ctx.fuso).pipe(
    Effect.map((agenda): ResultadoDaVerificacao => ({
      fire: true,
      pontos: pontosDoResumo({ agenda, manha: ctx.manha, agora: ctx.agora }),
    })),
  );
