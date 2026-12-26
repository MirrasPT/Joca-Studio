// JOCA: ROT — a porta das três camadas de uma rotina: verificação sem modelo, modelo de decisão e
// turno do JOCA, por esta ordem e parando na primeira que diz «nada». «Nada novo» não chama modelo
// nenhum. Nunca falha: um erro vira «Saltar» com o último resultado «falhou: …».
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { limparSegredos } from "../reg/segredos.ts";
// JOCA: TAREFAS
import { ligacaoVisivel } from "../../tarefas/ligacao.ts";
import { ModeloDeDecisao } from "./decisao/ModeloDeDecisao.ts";
import { JOCA_OCUPADO, LIMITE_POR_HORA } from "./portaRegisto.ts";
import {
  deveParar,
  dentroDoLimite,
  ErroDaVerificacao,
  FONTE_DA_VERIFICACAO,
  idDoTexto,
  JOCA_OPCOES_CAMADA_B,
  promptDaRotina,
} from "./regras.ts";
import type { AvisoNovo, EntradaDaPorta, Novidade, ResultadoDaPorta } from "./tipos.ts";
import { juntarPrecisam, lerEstadoDoEmail, textoDosEmails } from "./verificacoes/email.ts";
import { correrVerificacao, type EmailLido } from "./verificacoes/index.ts";
import { avisoDoResumo, filtrarPontos } from "./verificacoes/resumo.ts";

const eErroDaVerificacao = Schema.is(ErroDaVerificacao);

type Camada = ResultadoDaPorta["ultimo"]["camada"];

const saltar = (
  motivo: string,
  camada: Camada,
  resumo: string,
  resto: Partial<Omit<ResultadoDaPorta, "decisao" | "ultimo">> = {},
): ResultadoDaPorta => ({
  decisao: { _tag: "Saltar", motivo },
  estado: undefined,
  disparou: false,
  avisos: [],
  novidade: null,
  acoes: [],
  parar: null,
  bloqueio: null,
  ...resto,
  // Clean before it is cut: in a piece of a secret nobody recognises it.
  ultimo: { camada, resumo: limparSegredos(resumo).slice(0, 300) },
});

/** The check could not do its work. An alarm has no other time, so it needs to know. */
const falhar = (
  motivo: string,
  camada: Camada,
  detalhe: string,
  resto: Partial<Omit<ResultadoDaPorta, "decisao" | "ultimo">> = {},
): ResultadoDaPorta => ({
  ...saltar(motivo, camada, `falhou: ${detalhe}`, resto),
  decisao: { _tag: "Saltar", motivo, falhou: `A verificação falhou: ${detalhe}` },
});

const cortar = (texto: string, max: number) => {
  const limpo = limparSegredos(texto);
  return limpo.length <= max ? limpo : `${limpo.slice(0, max - 1)}…`;
};

// JOCA: JOCA-V2 — the notices' news as items for JOCA's chat, when a check has no ids of its own.
const novidadeDosAvisos = (fonte: string, avisos: ReadonlyArray<AvisoNovo>): Novidade | null =>
  avisos.length === 0
    ? null
    : {
        fonte,
        itens: avisos.map((aviso) => ({
          id: idDoTexto(
            "aviso",
            `${aviso.title}
${aviso.body}`,
          ),
          assunto: aviso.title,
          resumo: aviso.body,
        })),
      };

const passos = Effect.fn("correrPorta.passos")(function* (entrada: EntradaDaPorta) {
  const { rotina } = entrada;
  if (
    entrada.jocaOcupado &&
    rotina.scheduleType === "interval" &&
    rotina.check.kind !== "workers"
  ) {
    return saltar(JOCA_OCUPADO, "check", JOCA_OCUPADO);
  }
  if (!dentroDoLimite(entrada.disparosUltimaHora, rotina.maxPerHour)) {
    return saltar(LIMITE_POR_HORA, "check", LIMITE_POR_HORA);
  }

  const v = yield* correrVerificacao(rotina.check, entrada.estado, {
    rotina: { id: rotina.id, nome: rotina.nome },
    agora: entrada.agora,
    fuso: entrada.fuso,
    jocaProjectId: entrada.jocaProjectId,
    manha: entrada.manha,
  });
  const bloqueio = v.bloqueio ?? null;
  if (!v.fire) {
    const resto = { estado: v.state, bloqueio };
    return bloqueio === null
      ? saltar("nada novo", "check", "nada novo", resto)
      : {
          ...falhar("nada novo", "check", "falta a credencial", resto),
          ultimo: { camada: "check" as const, resumo: "falta a credencial" },
        };
  }
  const comum = {
    estado: v.state,
    disparou: true,
    bloqueio,
    parar: deveParar(rotina.stopWhen, v.message, entrada.agora, entrada.totalDisparos),
  };
  const fonte = { type: "routine" as const, routineId: rotina.id, routineName: rotina.nome };
  // JOCA: TAREFAS — news of the task service goes by the name the person gave it.
  const nomeDaFonte =
    (rotina.check.kind === "tasks" ? ligacaoVisivel()?.nome : undefined) ??
    FONTE_DA_VERIFICACAO[rotina.check.kind];
  const modelo = yield* ModeloDeDecisao;

  switch (rotina.check.kind) {
    case "workers": {
      const avisos = v.avisos ?? [];
      const acoes = v.acoes ?? [];
      return saltar("vigia", "check", `${avisos.length} avisos, ${acoes.length} ações`, {
        ...comum,
        avisos,
        novidade: novidadeDosAvisos(nomeDaFonte, avisos),
        acoes,
      });
    }
    case "morning": {
      const preferencias = entrada.manha?.preferencias ?? null;
      const pontos = yield* filtrarPontos(v.pontos ?? [], preferencias);
      const avisos = [avisoDoResumo(pontos, rotina)];
      return saltar(
        "resumo da manhã",
        preferencias === null ? "check" : "decision",
        `${pontos.length} pontos`,
        { ...comum, avisos, novidade: novidadeDosAvisos(nomeDaFonte, avisos) },
      );
    }
    case "always":
      return {
        ...saltar("", "joca", "turno do JOCA", comum),
        decisao: {
          _tag: "Enviar",
          prompt: promptDaRotina({
            nome: rotina.nome,
            instrucoes: rotina.instrucoes,
            mensagem: v.message ?? "",
            motivo: "rotina sem verificação: corre sempre",
          }),
        },
      } satisfies ResultadoDaPorta;
  }

  if (rotina.check.kind === "email" && rotina.preset === "email") {
    const emails: ReadonlyArray<EmailLido> = v.emails ?? [];
    const id = (email: EmailLido) => `e${email.uid}`;
    const resposta = yield* modelo.decidir({
      estado: [
        `Owner's instructions: ${rotina.instrucoes}`,
        ...emails.map((email) => `[${id(email)}]\n${textoDosEmails([email])}`),
      ].join("\n\n"),
      perguntas: Object.fromEntries(
        emails.map((email) => [
          id(email),
          {
            pergunta: `Does email ${id(email)} need the owner (a reply, a decision, a deadline or money)?`,
            opcoes: {
              sim: "Yes, it needs the owner.",
              nao: "No: newsletter, receipt or notification.",
            },
          },
        ]),
      ),
    });
    if (resposta._tag === "Falhou") {
      return falhar("modelo de decisão indisponível", "decision", resposta.detalhe, {
        bloqueio,
      });
    }
    const precisam = emails.filter((email) => resposta.respostas[id(email)] === "sim");
    const anterior = lerEstadoDoEmail(v.state);
    const avisos: ReadonlyArray<AvisoNovo> =
      precisam.length === 0
        ? []
        : [
            {
              kind: "needsYou",
              urgent: false,
              source: fonte,
              title: cortar(
                precisam.length === 1
                  ? `Email importante: ${precisam[0]!.assunto}`
                  : `${precisam.length} emails importantes`,
                120,
              ),
              body: cortar(
                precisam.map((email) => `• ${email.de}: ${email.assunto}`).join("\n"),
                1200,
              ),
            },
          ];
    return saltar(
      "emails vistos",
      "decision",
      `${precisam.length} de ${emails.length} emails precisam de ti`,
      {
        ...comum,
        estado:
          anterior === null
            ? v.state
            : { ...anterior, precisam: juntarPrecisam(anterior.precisam, precisam, entrada.agora) },
        avisos,
        novidade:
          precisam.length === 0
            ? null
            : {
                fonte: nomeDaFonte,
                itens: precisam.map((email) => ({
                  id: `email:${email.uid}`,
                  de: email.de,
                  assunto: email.assunto,
                  resumo: email.trecho,
                })),
              },
      },
    );
  }

  const mensagem = v.message ?? "";
  const resposta = yield* modelo.decidir({
    estado: [
      `Routine: ${rotina.nome}`,
      `Owner's instructions: ${rotina.instrucoes}`,
      "What the check found:",
      mensagem,
    ].join("\n"),
    perguntas: {
      camada: {
        pergunta: "Given the owner's instructions, what should happen with what the check found?",
        opcoes: JOCA_OPCOES_CAMADA_B,
      },
    },
  });
  if (resposta._tag === "Falhou") {
    return falhar("modelo de decisão indisponível", "decision", resposta.detalhe, {
      bloqueio,
    });
  }
  const escolha = resposta.respostas.camada;
  if (escolha === "avisar") {
    return saltar("avisado", "decision", "aviso ao dono", {
      ...comum,
      avisos: [
        {
          kind: "done",
          urgent: false,
          source: fonte,
          title: cortar(rotina.nome, 120),
          body: cortar(mensagem, 1200),
        },
      ],
      novidade: {
        fonte: nomeDaFonte,
        itens: v.itens ?? [{ id: idDoTexto("mensagem", mensagem), resumo: mensagem }],
      },
    });
  }
  if (escolha === "joca") {
    return {
      ...saltar("", "joca", "turno do JOCA", comum),
      decisao: {
        _tag: "Enviar",
        prompt: promptDaRotina({
          nome: rotina.nome,
          instrucoes: rotina.instrucoes,
          mensagem,
          motivo: "o modelo de decisão pediu o JOCA",
        }),
      },
    } satisfies ResultadoDaPorta;
  }
  return saltar("nada a dizer", "decision", "nada a dizer", comum);
});

export const correrPorta = (entrada: EntradaDaPorta) =>
  passos(entrada).pipe(
    Effect.catchCause((causa) => {
      const erro = Cause.squash(causa);
      const detalhe = eErroDaVerificacao(erro) ? erro.detalhe : "erro interno";
      return Effect.logWarning("JOCA routine gate failed", { routineId: entrada.rotina.id }).pipe(
        Effect.as(falhar("falhou", "check", detalhe)),
      );
    }),
  );
