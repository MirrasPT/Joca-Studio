// JOCA: MEM
import { assert, describe, expect, it } from "@effect/vitest";
import { AssistantId, DEFAULT_SERVER_SETTINGS, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { verEntrada } from "./ameacas.ts";
import { fazerEsperas } from "./JocaMemoriaRevisao.ts";
import {
  cortarMensagens,
  lerRespostaDaRevisao,
  linhaDasMudancas,
  MAXIMO_POR_MENSAGEM,
  MAXIMO_TOTAL,
  montarPedidoDeRevisao,
  podeRever,
} from "./revisao.ts";

const global = { type: "global" } as const;
const projeto = { type: "project", projectId: ProjectId.make("project:loja") } as const;
const dono = ["Mudei-me para Gaia no mês passado", "Prefiro respostas curtas, por favor"];

describe("montarPedidoDeRevisao", () => {
  it("states the secret and evidence rules and carries memory and conversation", () => {
    const pedido = montarPedidoDeRevisao({
      mensagens: [
        { autor: "owner", texto: dono[0]! },
        { autor: "assistant", texto: "Anotado." },
      ],
      memorias: [
        {
          tipo: "global",
          entradas: ["Mora no Porto", "O PIN do cartão é 4821"].map((texto) => verEntrada(texto)),
        },
        { tipo: "project", entradas: [] },
      ],
    });
    expect(pedido).toContain("Never save passwords, keys, codes");
    expect(pedido).toContain("literal quote from one of the owner's messages");
    expect(pedido).toContain(
      "<memory_global>\n- Mora no Porto\n- [BLOQUEADA: segredo]\n</memory_global>",
    );
    expect(pedido).toContain('{"global":[...],"project":[...]}');
    expect(pedido).not.toContain("only this assistant needs");
    expect(pedido).toContain("<owner>\nMudei-me para Gaia no mês passado\n</owner>");
    expect(pedido).toContain("<assistant>\nAnotado.\n</assistant>");
  });

  it("cuts each message and keeps the newest that fit", () => {
    const longa = "a".repeat(MAXIMO_POR_MENSAGEM + 50);
    const mensagens = Array.from({ length: 10 }, (_, index) => ({
      autor: "owner" as const,
      texto: `${index}${longa}`,
    }));
    const cortadas = cortarMensagens(mensagens);
    expect(cortadas.every((mensagem) => mensagem.texto.length === MAXIMO_POR_MENSAGEM)).toBe(true);
    expect(cortadas).toHaveLength(MAXIMO_TOTAL / MAXIMO_POR_MENSAGEM);
    expect(cortadas.at(-1)!.texto.startsWith("9")).toBe(true);
  });
});

describe("lerRespostaDaRevisao", () => {
  it("keeps proven adds, queues patch and remove, and drops missing, short or invented evidence", () => {
    const resposta = lerRespostaDaRevisao(
      `Here it is: ${JSON.stringify({
        global: [
          { action: "add", content: "Mora em Gaia", evidence: "mudei-me   para GAIA" },
          { action: "add", content: "Tem um cão", evidence: "tenho um cão" },
          { action: "add", content: "Curto", evidence: "curtas" },
          { action: "patch", oldText: "Porto", content: "Gaia", evidence: "Mudei-me para Gaia" },
        ],
        project: [
          { action: "remove", oldText: "longas", evidence: "Prefiro respostas curtas" },
          { action: "add", content: "Sem prova" },
        ],
        assistant: [
          { action: "add", content: "Não é um assistente", evidence: "Mudei-me para Gaia" },
        ],
      })}`,
      dono,
      [global, projeto],
    );
    expect(resposta).toEqual({
      _tag: "Valid",
      adicionar: [
        {
          scope: global,
          operacao: { action: "add", content: "Mora em Gaia" },
          evidence: "mudei-me   para GAIA",
        },
      ],
      propor: [
        {
          scope: global,
          action: "patch",
          oldText: "Porto",
          content: "Gaia",
          evidence: "Mudei-me para Gaia",
        },
        {
          scope: projeto,
          action: "remove",
          oldText: "longas",
          evidence: "Prefiro respostas curtas",
        },
      ],
    });
  });

  it("treats broken JSON as an invalid answer", () => {
    expect(lerRespostaDaRevisao("{ not json", dono, [global])._tag).toBe("Invalid");
    expect(lerRespostaDaRevisao("nothing to remember", dono, [global])._tag).toBe("Invalid");
  });
});

describe("podeRever", () => {
  it("sends only assistants' chats to the model until the person turns the others on", () => {
    const assistente = { type: "assistant", assistantId: AssistantId.make("ana") } as const;
    expect(podeRever([global, assistente], DEFAULT_SERVER_SETTINGS)).toBe(true);
    expect(podeRever([global, projeto], DEFAULT_SERVER_SETTINGS)).toBe(false);
    expect(podeRever([global, projeto], { jocaMemoryReviewAllChats: true })).toBe(true);
  });
});

describe("linhaDasMudancas", () => {
  it("says all that changed and what waits, and nothing when there is neither", () => {
    const mudanca = {
      scope: { type: "global" },
      added: ["Tem um gato"],
      removed: ["Mora em Braga"],
      edited: [{ from: "Gosta de chá", to: "Gosta de café" }],
    } as const;
    expect(linhaDasMudancas([mudanca], 1)).toBe(
      "Na memória: guardei «Tem um gato», mudei «Gosta de chá» para «Gosta de café» e apaguei «Mora em Braga».\nHá 1 mudança na memória à espera do teu sim.",
    );
    expect(linhaDasMudancas([], 0)).toBe("");
    const segredo = "O PIN do cartão é 4821";
    const linha = linhaDasMudancas(
      [{ ...mudanca, removed: [segredo], edited: [{ from: segredo, to: "PIN no cofre" }] }],
      0,
    );
    expect(linha).not.toContain("4821");
  });
});

it.effect(
  "a chat left waiting is reviewed once it is quiet, and a new run starts the wait again",
  () =>
    Effect.gen(function* () {
      const revistos: Array<string> = [];
      const esperas = yield* fazerEsperas((threadId) => Effect.sync(() => revistos.push(threadId)));
      const [ativo, antigo] = [ThreadId.make("ativo"), ThreadId.make("antigo")];
      yield* TestClock.adjust("1 hour");
      const agora = 60 * 60_000;
      yield* esperas.retomar({ threadId: ativo, tocadoEm: agora });
      yield* esperas.retomar({ threadId: antigo, tocadoEm: 0 });
      yield* TestClock.adjust("59 seconds");
      assert.deepEqual(revistos, []);
      yield* TestClock.adjust("1 second");
      assert.deepEqual(revistos, ["antigo"]);
      yield* TestClock.adjust("8 minutes");
      yield* esperas.recomecar(ativo);
      // Read late, the list from before the app closed does not shorten a wait that is under way.
      yield* esperas.retomar({ threadId: ativo, tocadoEm: 0 });
      yield* TestClock.adjust("599 seconds");
      assert.deepEqual(revistos, ["antigo"]);
      yield* TestClock.adjust("1 second");
      assert.deepEqual(revistos, ["antigo", "ativo"]);
    }).pipe(Effect.scoped),
);
