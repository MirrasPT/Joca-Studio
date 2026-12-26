import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { type JocaNotice, ScheduledTaskId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { ModeloDeDecisao } from "../decisao/ModeloDeDecisao.ts";
import type { PedidoDeDecisao, RespostaDeDecisao } from "../tipos.ts";
import { avisoDoResumo, filtrarPontos, pontosDoResumo } from "./resumo.ts";

const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T08:30:00.000Z"));
const manha = {
  estadoEmail: {
    uidValidity: 7,
    ultimoUid: 40,
    precisam: [
      { de: "Banco", assunto: "Pagamento em atraso", em: "2026-11-30T02:00:00.000Z" },
      { de: "Velho", assunto: "Antigo", em: "2026-11-28T02:00:00.000Z" },
    ],
  },
  estadoTrabalhadores: {
    versao: 1,
    fios: {
      "local:a": { estado: "espera", titulo: "Corrigir o login", local: true },
      "local:b": { estado: "trabalhar", titulo: "A trabalhar", local: true },
    },
    acabados: [{ titulo: "Traduzir o site", maquina: "Portátil", em: "2026-11-30T03:00:00.000Z" }],
    semLigacao: [],
  },
  avisosDaNoite: [{ title: "Expirou: aprovação do deploy" } as JocaNotice],
  preferencias: "Resumo da manhã — interessa: email do banco; não interessa: newsletters",
};

describe("pontosDoResumo", () => {
  it("lists one point per item, by category", () => {
    const pontos = pontosDoResumo({
      agenda: [{ hora: "09:30", titulo: "Dentista" }],
      manha,
      agora,
    });
    assert.deepStrictEqual(
      pontos.map((p) => [p.category, p.text]),
      [
        ["agenda", "09:30 Dentista"],
        ["email", "Email de Banco: Pagamento em atraso"],
        ["workers", "À espera de ti: Corrigir o login"],
        ["night", "Acabou: Traduzir o site (Portátil)"],
        ["notices", "Expirou: aprovação do deploy"],
      ],
    );
    assert.strictEqual(new Set(pontos.map((p) => p.id)).size, pontos.length);
  });

  it("says the calendar is not connected instead of leaving it out", () => {
    const pontos = pontosDoResumo({ agenda: null, manha: null, agora });
    assert.deepStrictEqual(
      pontos.map((p) => p.text),
      ["Agenda: sem ligação"],
    );
  });
});

describe("filtrarPontos", () => {
  const pontos = pontosDoResumo({ agenda: [], manha, agora });
  const modelo = (resposta: (p: PedidoDeDecisao) => RespostaDeDecisao, vistos: PedidoDeDecisao[]) =>
    Effect.provideService(ModeloDeDecisao, {
      decidir: (pedido) => Effect.sync(() => (vistos.push(pedido), resposta(pedido))),
      efetivo: Effect.succeed("plano" as const),
    });

  it.effect("asks only about email and night points, and hides what the model hides", () =>
    Effect.gen(function* () {
      const vistos: PedidoDeDecisao[] = [];
      const filtrados = yield* filtrarPontos(pontos, manha.preferencias).pipe(
        modelo(
          (pedido) => ({
            _tag: "Ok",
            fonte: "plano",
            respostas: Object.fromEntries(
              Object.keys(pedido.perguntas).map((id) => [
                id,
                id.startsWith("night") ? "esconder" : "mostrar",
              ]),
            ),
          }),
          vistos,
        ),
      );
      assert.deepStrictEqual(
        Object.keys(vistos[0]!.perguntas).map((id) => id.split("-")[0]),
        ["email", "night"],
      );
      assert.include(vistos[0]!.estado, "não interessa: newsletters");
      assert.isFalse(filtrados.some((p) => p.category === "night"));
      assert.isTrue(filtrados.some((p) => p.category === "agenda"));
    }),
  );

  it.effect("without preferences it does not call the model; a failure hides nothing", () =>
    Effect.gen(function* () {
      const vistos: PedidoDeDecisao[] = [];
      const falhou = () => ({ _tag: "Falhou", detalhe: "x", fonte: "plano" }) as const;
      assert.strictEqual(
        (yield* filtrarPontos(pontos, null).pipe(modelo(falhou, vistos))).length,
        pontos.length,
      );
      assert.strictEqual(vistos.length, 0);
      const todos = yield* filtrarPontos(pontos, manha.preferencias).pipe(modelo(falhou, vistos));
      assert.strictEqual(todos.length, pontos.length);
    }),
  );
});

describe("avisoDoResumo", () => {
  it("is one done notice that goes through quiet hours, with its points", () => {
    const pontos = pontosDoResumo({ agenda: null, manha: null, agora });
    const aviso = avisoDoResumo(pontos, {
      id: ScheduledTaskId.make("manha"),
      nome: "Resumo da manhã",
    });
    assert.strictEqual(aviso.kind, "done");
    assert.isTrue(aviso.ignorarSilencio);
    assert.deepStrictEqual(aviso.points, pontos);
    assert.strictEqual(aviso.body, "• Agenda: sem ligação");
  });
});
