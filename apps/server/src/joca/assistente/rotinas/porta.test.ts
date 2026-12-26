import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type JocaRoutineCheck,
  ProjectId,
  ProviderInstanceId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as TextGeneration from "../../../textGeneration/TextGeneration.ts";
import * as JocaGasto from "../../gasto/JocaGasto.ts";
import * as ModeloDeDecisaoModulo from "./decisao/ModeloDeDecisao.ts";
import { correrPorta } from "./porta.ts";
import { promptDaRotina } from "./regras.ts";
import type { EntradaDaPorta, PedidoDeDecisao } from "./tipos.ts";
import { compararPagina, textoDaPagina } from "./verificacoes/pagina.ts";

const { ModeloDeDecisao } = ModeloDeDecisaoModulo;
const agora = DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-30T10:00:00.000Z"));
const URL_DA_PAGINA = "https://loja.pt/bilhetes";
const pagina = { kind: "page", url: URL_DA_PAGINA } as const;
const estadoDaPagina = (html: string) => compararPagina(pagina, null, textoDaPagina(html)).state;

const entrada = (parcial: Partial<EntradaDaPorta> & { check?: JocaRoutineCheck } = {}) => {
  const { check, ...resto } = parcial;
  return {
    rotina: {
      id: ScheduledTaskId.make("rotina-1"),
      nome: "Bilhetes",
      instrucoes: "Avisa-me quando houver bilhetes.",
      check: check ?? pagina,
      stopWhen: null,
      maxPerHour: 6,
      preset: null,
      scheduleType: "interval",
      confirmedAt: "2026-11-29T10:00:00.000Z",
    },
    estado: estadoDaPagina("<p>Esgotado</p>"),
    disparosUltimaHora: 0,
    totalDisparos: 0,
    jocaOcupado: false,
    jocaProjectId: ProjectId.make("joca"),
    agora,
    fuso: "Europe/Lisbon",
    manha: null,
    ...resto,
  } satisfies EntradaDaPorta;
};

interface Contagens {
  http: number;
  decidir: PedidoDeDecisao[];
  textGeneration: number;
}

const servicos = (html: string, contagens: Contagens, shells: ReadonlyArray<unknown> = []) =>
  Layer.mergeAll(
    NodeServices.layer,
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) => {
        contagens.http += 1;
        return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(html)));
      }),
    ),
    Layer.succeed(ServerSecretStore.ServerSecretStore, {
      get: () => Effect.succeedNone,
    } as unknown as ServerSecretStore.ServerSecretStore["Service"]),
    Layer.succeed(ThreadManagementService, {
      listActiveShellIndex: () =>
        Effect.succeed(
          shells.map((s) => ({ ...(s as object), mayBeLive: true, hasRemoteTasks: false })),
        ),
      getThreadShell: (id: ThreadId) =>
        Effect.succeed(shells.find((s) => (s as { id: ThreadId }).id === id) ?? null),
    } as unknown as ThreadManagementService["Service"]),
  );

const modeloFalso = (
  resposta: string | null,
  contagens: Contagens,
  detalhe = "plano indisponível",
) =>
  Layer.succeed(ModeloDeDecisao, {
    decidir: (pedido) =>
      Effect.sync(() => {
        contagens.decidir.push(pedido);
        return resposta === null
          ? ({ _tag: "Falhou", detalhe, fonte: "plano" } as const)
          : ({ _tag: "Ok", respostas: { camada: resposta }, fonte: "jev" } as const);
      }),
    efetivo: Effect.succeed("jev" as const),
  });

const correr = (
  dados: EntradaDaPorta,
  opcoes: {
    html?: string;
    resposta?: string | null;
    detalhe?: string;
    shells?: ReadonlyArray<unknown>;
  } = {},
) => {
  const contagens: Contagens = { http: 0, decidir: [], textGeneration: 0 };
  return correrPorta(dados).pipe(
    Effect.provide(
      Layer.mergeAll(
        servicos(opcoes.html ?? "<p>Esgotado</p>", contagens, opcoes.shells),
        modeloFalso(
          opcoes.resposta === undefined ? "nada" : opcoes.resposta,
          contagens,
          opcoes.detalhe,
        ),
      ),
    ),
    Effect.map((resultado) => ({ resultado, contagens })),
  );
};

describe("correrPorta", () => {
  it.effect("nothing new: no model call at all, and the run is skipped", () =>
    Effect.gen(function* () {
      const { resultado, contagens } = yield* correr(entrada());
      assert.deepStrictEqual(resultado.decisao, { _tag: "Saltar", motivo: "nada novo" });
      assert.strictEqual(contagens.decidir.length, 0);
      assert.isFalse(resultado.disparou);
    }),
  );

  it.effect("nothing new does not reach the plan's model either (real decision service)", () =>
    Effect.gen(function* () {
      const contagens: Contagens = { http: 0, decidir: [], textGeneration: 0 };
      const modeloReal = ModeloDeDecisaoModulo.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerSettings.layerTest({ jocaDecisionProvider: "plan" }),
            Layer.succeed(TextGeneration.TextGeneration, {
              generateTranscriptionPostProcessing: () =>
                Effect.sync(() => {
                  contagens.textGeneration += 1;
                  return { transcription: '{"camada":"joca"}' };
                }),
            } as unknown as TextGeneration.TextGeneration["Service"]),
            Layer.succeed(ProviderRegistry.ProviderRegistry, {
              getProviders: Effect.succeed([
                {
                  instanceId: ProviderInstanceId.make("claude"),
                  driver: "claudeAgent",
                  enabled: true,
                  auth: { status: "authenticated" },
                },
              ]),
            } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
            Layer.succeed(JocaGasto.JocaGasto, {
              record: () => Effect.void,
            } as unknown as JocaGasto.JocaGasto["Service"]),
            servicos("", contagens),
            NodeServices.layer,
            SecureRandom.layerWebCrypto,
          ),
        ),
      );
      const camadas = Layer.mergeAll(servicos("<p>Esgotado</p>", contagens), modeloReal);
      const igual = yield* correrPorta(entrada()).pipe(Effect.provide(camadas));
      assert.strictEqual(igual.decisao._tag, "Saltar");
      assert.strictEqual(contagens.textGeneration, 0);
      const mudou = yield* correrPorta(entrada()).pipe(
        Effect.provide(Layer.mergeAll(servicos("<p>Há bilhetes</p>", contagens), modeloReal)),
      );
      assert.strictEqual(mudou.decisao._tag, "Enviar");
      assert.strictEqual(contagens.textGeneration, 1);
    }),
  );

  it.effect("always: sends the routine's turn without asking the decision model", () =>
    Effect.gen(function* () {
      const { resultado, contagens } = yield* correr(entrada({ check: { kind: "always" } }));
      assert.strictEqual(resultado.decisao._tag, "Enviar");
      assert.include((resultado.decisao as { prompt: string }).prompt, "[NADA]");
      assert.strictEqual(contagens.decidir.length, 0);
      assert.isTrue(resultado.disparou);
      assert.strictEqual(resultado.ultimo.camada, "joca");
    }),
  );

  it.effect("page changed and the model says «nada»: skipped, no notice", () =>
    Effect.gen(function* () {
      const { resultado, contagens } = yield* correr(entrada(), { html: "<p>Há bilhetes</p>" });
      assert.strictEqual(resultado.decisao._tag, "Saltar");
      assert.strictEqual(resultado.avisos.length, 0);
      assert.isTrue(resultado.disparou);
      assert.strictEqual(contagens.decidir.length, 1);
      assert.include(contagens.decidir[0]!.estado, "Há bilhetes");
    }),
  );

  it.effect("«avisar» leaves one done notice with what changed", () =>
    Effect.gen(function* () {
      const { resultado } = yield* correr(entrada(), {
        html: "<p>Há bilhetes</p>",
        resposta: "avisar",
      });
      assert.strictEqual(resultado.decisao._tag, "Saltar");
      assert.strictEqual(resultado.avisos.length, 1);
      assert.strictEqual(resultado.avisos[0]!.kind, "done");
      assert.include(resultado.avisos[0]!.body, "Há bilhetes");
    }),
  );

  // JOCA: JOCA-V2
  it.effect("«avisar» also hands the same news to JOCA's chat, with a stable id", () =>
    Effect.gen(function* () {
      const uma = yield* correr(entrada(), { html: "<p>Há bilhetes</p>", resposta: "avisar" });
      const outra = yield* correr(entrada(), { html: "<p>Há bilhetes</p>", resposta: "avisar" });
      const novidade = uma.resultado.novidade;
      assert.strictEqual(novidade?.fonte, "Página");
      assert.strictEqual(novidade?.itens.length, 1);
      assert.include(novidade!.itens[0]!.resumo, "Há bilhetes");
      assert.strictEqual(outra.resultado.novidade?.itens[0]!.id, novidade!.itens[0]!.id);
    }),
  );

  // JOCA: JOCA-V2
  it.effect("«nada» brings nothing to JOCA's chat", () =>
    Effect.gen(function* () {
      const { resultado } = yield* correr(entrada(), { html: "<p>Há bilhetes</p>" });
      assert.isNull(resultado.novidade);
    }),
  );

  it.effect("«joca» sends the contract's text for the routine's turn", () =>
    Effect.gen(function* () {
      const { resultado } = yield* correr(entrada(), {
        html: "<p>Há bilhetes</p>",
        resposta: "joca",
      });
      assert.deepStrictEqual(resultado.decisao, {
        _tag: "Enviar",
        prompt: promptDaRotina({
          nome: "Bilhetes",
          instrucoes: "Avisa-me quando houver bilhetes.",
          mensagem: `A página ${URL_DA_PAGINA} mudou.\nHá bilhetes`,
          motivo: "o modelo de decisão pediu o JOCA",
        }),
      });
    }),
  );

  it.effect("a failed decision skips and keeps the previous state, so the next run retries", () =>
    Effect.gen(function* () {
      const { resultado } = yield* correr(entrada(), {
        html: "<p>Há bilhetes</p>",
        resposta: null,
      });
      assert.strictEqual(resultado.decisao._tag, "Saltar");
      assert.isUndefined(resultado.estado);
      assert.include(resultado.ultimo.resumo, "falhou");
    }),
  );

  it.effect("a summary or a notice cut through a password never holds its start", () =>
    Effect.gen(function* () {
      // As long as it takes for the cut to fall right before the «@».
      const morada = "https://ana:Zq9inventada@exemplo.pt";
      const ate = (corte: number, antes: string) =>
        `${"x".repeat(corte - antes.length - "https://ana:Zq9inv".length - 1)} ${morada}`;
      const resumo = yield* correr(entrada(), {
        html: "<p>Há bilhetes</p>",
        resposta: null,
        detalhe: ate(300, "falhou: "),
      });
      assert.notInclude(resumo.resultado.ultimo.resumo, "Zq9");
      const aviso = yield* correr(entrada(), {
        html: `<p>${ate(1199, `A página ${URL_DA_PAGINA} mudou.\n`)} fim</p>`,
        resposta: "avisar",
      });
      assert.notInclude(aviso.resultado.avisos[0]!.body, "Zq9");
    }),
  );

  it.effect("stopWhen.contains met: stop", () =>
    Effect.gen(function* () {
      const dados = entrada();
      const { resultado } = yield* correr(
        { ...dados, rotina: { ...dados.rotina, stopWhen: { contains: "bilhetes" } } },
        { html: "<p>Há bilhetes</p>", resposta: "avisar" },
      );
      assert.deepStrictEqual(resultado.parar, { motivo: "apareceu «bilhetes»" });
    }),
  );

  it.effect("JOCA busy on an interval routine: skipped before the check runs", () =>
    Effect.gen(function* () {
      const { resultado, contagens } = yield* correr(entrada({ jocaOcupado: true }));
      assert.deepStrictEqual(resultado.decisao, { _tag: "Saltar", motivo: "JOCA ocupado" });
      assert.strictEqual(contagens.http, 0);
      assert.isUndefined(resultado.estado);
    }),
  );

  it.effect("over the hourly limit: skipped before the check runs", () =>
    Effect.gen(function* () {
      const { resultado, contagens } = yield* correr(entrada({ disparosUltimaHora: 6 }));
      assert.deepStrictEqual(resultado.decisao, { _tag: "Saltar", motivo: "limite por hora" });
      assert.strictEqual(contagens.http, 0);
    }),
  );

  it.effect("a check that fails becomes a skipped run that says why", () =>
    Effect.gen(function* () {
      const { resultado } = yield* correr(entrada({ check: { kind: "page", url: "ftp://x" } }));
      assert.strictEqual(resultado.decisao._tag, "Saltar");
      assert.strictEqual(resultado.ultimo.resumo, "falhou: o endereço da página não é http(s)");
    }),
  );

  it.effect(
    "workers: notices without ever calling the model, and no actions on a pending request",
    () =>
      Effect.gen(function* () {
        const shell = {
          id: ThreadId.make("fio-1"),
          projectId: ProjectId.make("site"),
          title: "Corrigir o login",
          status: "waiting",
          latestRunId: "run-1",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("pedido-1"),
            kind: "command",
            createdAt: DateTime.makeUnsafe(agora.getTime()),
          },
          lastErrorClass: "transport_error",
          latestRunStopRequested: false,
          updatedAt: DateTime.makeUnsafe(agora.getTime()),
          archivedAt: null,
          deletedAt: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "fio-1" },
        };
        const { resultado, contagens } = yield* correr(
          entrada({
            check: { kind: "workers", stalledMinutes: 30 },
            estado: null,
            jocaOcupado: true,
          }),
          { shells: [shell] },
        );
        assert.strictEqual(contagens.decidir.length, 0);
        assert.strictEqual(resultado.decisao._tag, "Saltar");
        assert.strictEqual(resultado.acoes.length, 0);
        assert.deepStrictEqual(
          resultado.avisos.map((a) => a.title),
          ["À espera de ti: Corrigir o login"],
        );
      }),
  );
});
