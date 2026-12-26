// JOCA: COFRE-SRV
import * as NodeUtil from "node:util";

import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  EnvironmentId,
  type JocaCofreDesktopPedido,
  JocaCofreDesktopPedido as PedidoSchema,
  JocaCofreDesktopResposta,
  type JocaNotice,
  JocaVaultCardsList,
  JocaVaultStatus,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as JocaLimitesLayer from "../assistente/reg/limites/JocaLimites.ts";
import { type EntradaNova, JocaLimites, JocaRegisto } from "../assistente/reg/tipos.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../assistente/rotinas/tipos.ts";
import { JocaCopias } from "../copias/JocaCopias.ts";
import { gravarMaquina } from "./armazem.ts";
import { semChave } from "./chaves.ts";
import { abrirCom, novaChaveDePares, selarPara } from "./cifra.ts";
import * as JocaCofreLayer from "./JocaCofre.ts";
import * as JocaCofreMotor from "./JocaCofreMotor.ts";
import { TAPADO } from "./navegador/redigir.ts";
import { fazerVerificador } from "./pedidos.ts";
import { podePagarAqui } from "./pagamentos/ferramenta.ts";
import {
  CARTAO_DE_TESTE,
  chaveDeTeste,
  mostraSegredo,
  parDeTeste,
  SEGREDOS_DE_TESTE,
  semIds,
} from "./testkit.ts";
import { JocaCofre, JocaPagamentos } from "./tipos.ts";

const HOST = EnvironmentId.make("env-cofre");
const encodeLista = Schema.encodeSync(JocaVaultCardsList);
const encodeEstado = Schema.encodeSync(JocaVaultStatus);
const decodePedidoSelado = Schema.decodeUnknownSync(Schema.fromJsonString(PedidoSchema));
const encodeResposta = Schema.encodeSync(Schema.fromJsonString(JocaCofreDesktopResposta));
const semSegredos = (texto: string) => {
  for (const segredo of SEGREDOS_DE_TESTE)
    assert.isFalse(mostraSegredo(semIds(texto), segredo), `mostra «${segredo}»`);
};

interface Opcoes {
  readonly chave?: Uint8Array | null;
  readonly computador?: ReturnType<typeof parDeTeste>;
  readonly peer?: PeerMcpClient.PeerMcpClient["Service"];
}

const montar = (opcoes: Opcoes = {}) => {
  const avisos: Array<AvisoNovo & { readonly id: string; status: JocaNotice["status"] }> = [];
  const registos: Array<EntradaNova> = [];
  const logs: Array<string> = [];
  const tocados: Array<string> = [];
  const chave = opcoes.chave === undefined ? chaveDeTeste() : opcoes.chave;
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      Layer.effect(
        ServerConfig.ServerConfig,
        Effect.gen(function* () {
          const base = yield* Effect.service(ServerConfig.ServerConfig).pipe(
            Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
          );
          return {
            ...base,
            ...(chave === null
              ? {}
              : {
                  jocaCofre: {
                    chave: Redacted.make(chave),
                    ...(opcoes.computador === undefined
                      ? {}
                      : { aprovador: { id: "pc", publicKeyJwk: opcoes.computador.jwk } }),
                  },
                }),
          };
        }),
      ),
      SecureRandom.layerWebCrypto,
      Layer.mock(JocaAvisos.JocaAvisos)({
        criar: (novo) =>
          Effect.sync(() => {
            const id = `aviso-${avisos.length + 1}`;
            avisos.push({ ...novo, id, status: "open" });
            return { id } as JocaNotice;
          }),
        atualizar: (id, mudar) =>
          Effect.sync(() => {
            const aviso = avisos.find((item) => item.id === id);
            if (aviso !== undefined) aviso.status = mudar({ status: "open" } as JocaNotice).status;
            return {} as JocaNotice;
          }),
      }),
      Layer.mock(JocaRegisto)({
        registar: (entrada) => Effect.sync(() => void registos.push(entrada)),
      }),
      Layer.mock(PeerLinks.PeerLinks)({
        names: Effect.succeed([{ environmentId: HOST, label: "Mac" }]),
      }),
      ...(opcoes.peer === undefined
        ? []
        : [Layer.succeed(PeerMcpClient.PeerMcpClient, opcoes.peer)]),
    );
  const espiao = Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const real = yield* FileSystem.FileSystem;
      const anotar = (caminho: string) => {
        if (caminho.includes("cofre.bin")) tocados.push(caminho);
      };
      const espiado: FileSystem.FileSystem = {
        ...real,
        readFile: (caminho) => {
          anotar(caminho);
          return real.readFile(caminho);
        },
        writeFile: (caminho, dados, extra) => {
          anotar(caminho);
          return real.writeFile(caminho, dados, extra);
        },
      };
      return espiado;
    }),
  );
  const capturar = Logger.layer(
    [Logger.make(({ message }) => void logs.push(NodeUtil.inspect(message, { depth: 8 })))],
    { mergeWithExisting: false },
  );
  const correr = <A, E>(
    body: (
      cofre: JocaCofre["Service"],
      contexto: {
        readonly baseDir: string;
        readonly reconstruir: Effect.Effect<
          JocaCofre["Service"],
          never,
          FileSystem.FileSystem | Path.Path
        >;
      },
    ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | SecureRandom.SecureRandom>,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-cofre-test-" });
      yield* TestClock.setTime(Date.parse("2026-12-01T10:00:00.000Z"));
      const construir = Effect.service(JocaCofre).pipe(
        Effect.provide(
          JocaCofreLayer.layer.pipe(Layer.provide(servicos(baseDir)), Layer.provide(espiao)),
        ),
        Effect.scoped,
        Effect.orDie,
      );
      return yield* body(yield* construir, { baseDir, reconstruir: construir }).pipe(
        Effect.provide(Layer.mergeAll(SecureRandom.layerWebCrypto, espiao)),
      );
    }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(capturar, NodeServices.layer)));
  return { avisos, registos, logs, tocados, correr };
};

it.effect("keeps cards out of every answer, error, log and log entry", () => {
  const { registos, logs, correr } = montar();
  return correr((cofre) =>
    Effect.gen(function* () {
      const cartao = yield* cofre.juntarCartao(CARTAO_DE_TESTE);
      assert.strictEqual(cartao.last4, "4242");
      assert.strictEqual(cartao.brand, "Visa");
      const lista = { cards: yield* cofre.cartoes };
      semSegredos(JSON.stringify(encodeLista(lista)));
      semSegredos(JSON.stringify(encodeEstado(yield* cofre.estado)));
      for (const mau of [
        { ...CARTAO_DE_TESTE, number: "4242 4242 4242 4241" },
        { ...CARTAO_DE_TESTE, cvc: "98" },
      ]) {
        const erro = yield* cofre.juntarCartao(mau).pipe(Effect.flip);
        assert.strictEqual(erro.reason, "invalid");
        semSegredos(erro.detail);
      }
      const mudado = yield* cofre.mudarCartao({ id: cartao.id, label: "Viagens" });
      assert.strictEqual(mudado.label, "Viagens");
      const conflito = yield* cofre.cartaoParaEntrar(cartao.id, 1).pipe(Effect.flip);
      assert.strictEqual(conflito.reason, "conflict");
      const paraEntrar = yield* cofre.cartaoParaEntrar(cartao.id, 2);
      assert.strictEqual(paraEntrar.number, "4242424242424242");
      assert.isTrue(cofre.contemCartaoGuardado(`{"text":"card 4242-4242-4242-4242"}`));
      assert.isFalse(cofre.contemCartaoGuardado("5555 5555 5555 4444"));
      yield* cofre.tirarCartao({ id: cartao.id });
      assert.deepStrictEqual(yield* cofre.cartoes, []);
      assert.isFalse(cofre.contemCartaoGuardado("4242424242424242"));
      semSegredos(JSON.stringify(registos));
      semSegredos(logs.join("\n"));
    }),
  );
});

it.effect(
  "keeps every saved value out of answers, errors, logs, the log and the files on disk",
  () => {
    const { avisos, registos, logs, correr } = montar();
    const valores = {
      login: "Hunter2-Teste",
      totp: "JBSWY3DPEHPK3PXPJBSWY3DP",
      pin: "pin-Zx81-Teste",
      apiKey: "sk-teste/chave+Qw7?&fim",
      nif: "PT999999990",
      address: "Rua do Exemplo Inventado 12",
    };
    const site = "https://api.exemplo.test";
    return correr((cofre, { baseDir }) =>
      Effect.gen(function* () {
        const ditos: Array<unknown> = [];
        const dizer = <A, E, R>(efeito: Effect.Effect<A, E, R>) =>
          efeito.pipe(
            Effect.exit,
            Effect.tap((fim) => Effect.sync(() => void ditos.push(fim))),
          );
        yield* dizer(
          cofre.executar({
            op: "guardar",
            origin: site,
            username: "maria",
            password: valores.login,
          }),
        );
        yield* dizer(cofre.executar({ op: "listar" }));
        yield* dizer(
          cofre.executar({ op: "paraPreencher", origin: "https://api.exemplo.test.mau.example" }),
        );
        const comum = { label: "Loja", sites: [site] };
        for (const kind of ["totp", "pin", "apiKey"] as const) {
          yield* dizer(cofre.guardarItem({ ...comum, kind, secret: valores[kind] }));
          // Too long: the error must not quote it.
          yield* dizer(
            cofre.guardarItem({ ...comum, kind, secret: `${valores[kind]}!`.repeat(4000) }),
          );
        }
        const { nif, address } = valores;
        yield* dizer(cofre.guardarItem({ ...comum, kind: "personal", personal: { nif, address } }));
        yield* dizer(
          cofre.guardarItem({ ...comum, kind: "personal", personal: { nif: nif.repeat(99) } }),
        );
        yield* dizer(cofre.itens);
        yield* dizer(cofre.estado);

        const usar = <A extends Schema.Json, E>(
          uso: (chave: string) => Effect.Effect<A, E>,
          origin = site,
        ) =>
          cofre.usarChave({ nome: "loja", origin }, (chave) =>
            Effect.logInfo("a pedir", chave).pipe(Effect.andThen(uso(Redacted.value(chave)))),
          );
        // It is really the key that the work gets.
        assert.isTrue(yield* usar((chave) => Effect.succeed(chave === valores.apiKey)));
        yield* dizer(
          usar((chave) =>
            Effect.succeed({
              [chave]: [chave, encodeURIComponent(chave)],
              autorizacao: ["", "u:", "ab:"].map((antes) =>
                Buffer.from(`${antes}${chave}@fim`).toString("base64url"),
              ),
            }),
          ),
        );
        yield* dizer(usar((chave) => Effect.fail(`401 for ${chave}`)));
        yield* dizer(usar((chave) => Effect.die(new Error(`https://x.test/?key=${chave}`))));
        let correu = false;
        const recusado = yield* usar(
          () => Effect.sync(() => (correu = true)),
          "https://api.exemplo.test.mau.example",
        ).pipe(Effect.flip);
        assert.strictEqual(recusado.reason, "invalid");
        assert.isFalse(correu);

        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const ficheiros: Array<string> = [];
        for (const nome of yield* fileSystem.readDirectory(baseDir, { recursive: true })) {
          const caminho = path.join(baseDir, nome);
          if ((yield* fileSystem.stat(caminho)).type !== "File") continue;
          ficheiros.push(Buffer.from(yield* fileSystem.readFile(caminho)).toString("latin1"));
        }
        assert.isTrue(ficheiros.some((texto) => texto.startsWith("JCOF1")));
        const tudo = [
          NodeUtil.inspect([ditos, avisos, registos], { depth: 20, maxStringLength: null }),
          ...logs,
          ...ficheiros,
        ].join("\n");
        assert.include(tudo, "Loja");
        for (const valor of Object.values(valores)) {
          const base64 = Buffer.from(valor).toString("base64url").replace(/.$/, "");
          for (const forma of [valor, encodeURIComponent(valor), base64]) {
            assert.notInclude(tudo, forma);
          }
        }
      }),
    );
  },
);

it.effect("without a key it neither opens nor creates the vault", () => {
  const { tocados, correr } = montar({ chave: null });
  return correr((cofre) =>
    Effect.gen(function* () {
      assert.strictEqual((yield* cofre.estado).state, "noKey");
      // JOCA: JOCA-CHEFE — sem `maquina.json` a casa está por escolher.
      assert.isFalse((yield* cofre.estado).chosen);
      const erro = yield* cofre.juntarCartao(CARTAO_DE_TESTE).pipe(Effect.flip);
      assert.strictEqual(erro.reason, "noKey");
      const resposta = yield* cofre.executar({ op: "listar" });
      assert.deepStrictEqual(resposta, { ok: false, motivo: "sem-chave" });
      assert.deepStrictEqual(tocados, []);
    }),
  );
});

it.effect("saves, offers, fills and imports passwords without duplicating", () => {
  const { correr } = montar();
  return correr((cofre, { reconstruir }) =>
    Effect.gen(function* () {
      const loja = { origin: "https://loja.test", username: "maria", password: "Hunter2-Teste" };
      assert.deepStrictEqual(yield* cofre.executar({ op: "oferta", ...loja }), {
        ok: true,
        valor: { tipo: "nova" },
      });
      yield* cofre.executar({ op: "guardar", ...loja });
      const importar: JocaCofreDesktopPedido = {
        op: "importar",
        entradas: [
          { ...loja, updatedAt: 1 },
          { ...loja, username: "joao", updatedAt: 1 },
        ],
        nunca: ["https://nunca.test"],
      };
      const primeira = yield* cofre.executar(importar);
      assert.deepStrictEqual(primeira, {
        ok: true,
        valor: { imported: 1, updated: 0, kept: 1 },
      });
      const segunda = yield* cofre.executar(importar);
      assert.deepStrictEqual(segunda, { ok: true, valor: { imported: 0, updated: 0, kept: 2 } });
      const depois = yield* reconstruir;
      const lista = yield* depois.executar({ op: "listar" });
      assert.isTrue(lista.ok);
      semSegredos(JSON.stringify(lista));
      const preencher = yield* depois.executar({
        op: "paraPreencher",
        origin: "https://loja.test",
        username: "maria",
      });
      assert.deepStrictEqual(preencher, {
        ok: true,
        valor: { ok: true, entrada: loja },
      });
      const outraOrigem = yield* depois.executar({
        op: "paraPreencher",
        origin: "https://outra.test",
      });
      assert.deepStrictEqual(outraOrigem, { ok: true, valor: { ok: false, reason: "noLogin" } });
    }),
  );
});

it.effect("on another machine's vault it never touches cofre.bin and seals what it sends", () => {
  const par = novaChaveDePares();
  const argumentos: Array<Record<string, unknown>> = [];
  const { sessao, verificar } = fazerVerificador();
  const peer = PeerMcpClient.PeerMcpClient.of({
    call: Effect.fn("peer")(function* (input) {
      const now = yield* Clock.currentTimeMillis;
      argumentos.push(input.arguments);
      assert.strictEqual(input.tool, "joca_vault_peer");
      if (input.arguments.hello !== undefined) {
        return { session: sessao, now, publicKey: par.publicaSpki, vaultId: "v1" } as never;
      }
      const assinado = verificar(
        abrirCom(par.privadaPkcs8, input.arguments.envelope as string),
        HOST,
        now,
      );
      if (typeof assinado === "string") return { renew: true } as never;
      const pedido = decodePedidoSelado(assinado.pedido);
      assert.strictEqual(pedido.op, "paraPreencher");
      const resposta = encodeResposta({
        ok: true,
        valor: {
          ok: true,
          entrada: { origin: "https://loja.test", username: "maria", password: "Hunter2-Teste" },
        },
      });
      return { envelope: selarPara(assinado.replyKey!, resposta) } as never;
    }),
  });
  const { tocados, correr } = montar({ peer });
  return correr((_cofre, { baseDir, reconstruir }) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const chatPrincipal = {
        thread: {
          threadId: ThreadId.make("thread:joca"),
          providerSessionId: "s",
          providerInstanceId: ProviderInstanceId.make("x"),
        },
        joca: true,
      } as unknown as McpInvocationContext.McpInvocationScope;
      assert.isTrue(JocaCofreLayer.pagamentosAqui());
      assert.isTrue(podePagarAqui(chatPrincipal));
      yield* gravarMaquina(path.join(baseDir, "userdata", "joca-cofre"), HOST).pipe(Effect.orDie);
      tocados.length = 0;
      const cofre = yield* reconstruir;
      assert.strictEqual((yield* cofre.estado).state, "remote");
      assert.isFalse(JocaCofreLayer.pagamentosAqui());
      assert.isFalse(podePagarAqui(chatPrincipal));
      assert.strictEqual((yield* cofre.estado).host?.label, "Mac");
      assert.isTrue((yield* cofre.estado).chosen);
      const resposta = yield* cofre.executar({ op: "paraPreencher", origin: "https://loja.test" });
      assert.isTrue(resposta.ok);
      assert.strictEqual(
        (yield* cofre.juntarCartao(CARTAO_DE_TESTE).pipe(Effect.flip)).reason,
        "remote",
      );
      const enviados = JSON.stringify(argumentos);
      assert.notInclude(enviados, "Hunter2-Teste");
      assert.notInclude(enviados, "loja.test");
      for (const args of argumentos) {
        for (const nome of Object.keys(args)) {
          assert.include(["hello", "envelope"], nome);
        }
      }
      assert.deepStrictEqual(tocados, []);
    }),
  );
});

it.effect("authorises a phone only with this computer's signature, once", () => {
  const computador = parDeTeste();
  const telemovel = parDeTeste();
  const { avisos, correr } = montar({ computador });
  return correr((cofre) =>
    Effect.gen(function* () {
      const pedido = yield* cofre.inscrever({
        label: "Pixel 9",
        platform: "android",
        publicKeyJwk: telemovel.jwk,
      });
      assert.strictEqual(avisos[0]?.title, "Autorizar «Pixel 9» a aprovar pagamentos?");
      assert.deepStrictEqual(avisos[0]?.action, {
        type: "approver",
        enrollmentId: pedido.enrollmentId,
      });
      assert.isTrue(avisos[0]?.urgent);
      const vista = yield* cofre.lerInscricao(pedido.enrollmentId);
      const desafio = vista.challenge!;
      assert.include(desafio, "telemóvel «Pixel 9»");
      const semProva = yield* cofre
        .decidirInscricao({ enrollmentId: pedido.enrollmentId, decision: "approve" })
        .pipe(Effect.flip);
      assert.strictEqual(semProva.reason, "biometric");
      const doTelemovel = yield* cofre
        .decidirInscricao({
          enrollmentId: pedido.enrollmentId,
          decision: "approve",
          proof: { deviceId: pedido.deviceId, signature: telemovel.assinar(desafio) },
        })
        .pipe(Effect.flip);
      assert.strictEqual(doTelemovel.reason, "biometric");
      const status = yield* cofre.decidirInscricao({
        enrollmentId: pedido.enrollmentId,
        decision: "approve",
        proof: { deviceId: "pc", signature: computador.assinar(desafio) },
      });
      assert.deepStrictEqual(
        status.approvers.map((aprovador) => aprovador.label),
        ["Este computador", "Pixel 9"],
      );
      assert.strictEqual(avisos[0]?.status, "approved");
      const outraVez = yield* cofre
        .decidirInscricao({
          enrollmentId: pedido.enrollmentId,
          decision: "approve",
          proof: { deviceId: "pc", signature: computador.assinar(desafio) },
        })
        .pipe(Effect.flip);
      assert.strictEqual(outraVez.reason, "conflict");
      assert.strictEqual((yield* cofre.tirarAprovador("pc").pipe(Effect.flip)).reason, "invalid");
      const semTelemovel = yield* cofre.tirarAprovador(pedido.deviceId);
      assert.strictEqual(semTelemovel.approvers.length, 1);
      assert.isFalse((yield* cofre.aprovadores).some((a) => a.id === pedido.deviceId));
    }),
  );
});

it.effect("the spending limits take the vault's cards once the vault's worker starts", () => {
  const { correr } = montar();
  return correr((cofre, { baseDir }) =>
    Effect.gen(function* () {
      const cartao = yield* cofre.juntarCartao(CARTAO_DE_TESTE);
      const limites = yield* Effect.service(JocaLimites).pipe(
        Effect.provide(
          JocaLimitesLayer.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                ServerConfig.layerTest(baseDir, baseDir),
                Layer.mock(JocaRegisto)({
                  registar: () => Effect.void,
                  desde: () => Effect.succeed([]),
                }),
                Layer.mock(JocaAvisos.JocaAvisos)({ abertosComPedido: () => Effect.succeed([]) }),
              ),
            ),
          ),
        ),
      );
      const pedido = {
        cardId: cartao.id,
        limits: { currency: "EUR", perPaymentMinor: 5000, perMonthMinor: 20_000 },
      };
      const semFonte = yield* limites.definir(pedido).pipe(Effect.flip);
      assert.strictEqual(semFonte.reason, "unavailable");
      yield* Effect.gen(function* () {
        const motor = yield* JocaCofreMotor.make;
        yield* motor.start();
        const snapshot = yield* limites.definir(pedido);
        assert.deepStrictEqual(
          snapshot.cards.map((item) => [item.cardId, item.limits?.perPaymentMinor]),
          [[cartao.id, 5000]],
        );
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(JocaCofre, cofre),
            Layer.mock(JocaAvisos.JocaAvisos)({ todos: Effect.succeed([]) }),
            Layer.mock(ThreadManagementService.ThreadManagementService)({}),
            Layer.mock(JocaCopias)({ arrancar: Effect.void, varrer: Effect.void }),
            Layer.mock(JocaPagamentos)({
              arrancar: Effect.void,
              varrer: Effect.void,
              retomar: () => Effect.void,
            }),
          ),
        ),
        Effect.scoped,
      );
    }),
  );
});

it.effect("says what a file would bring before saving it, and gives old passwords back", () => {
  const { registos, logs, correr } = montar();
  return correr((cofre) =>
    Effect.gen(function* () {
      const antiga = "Antiga-Hunter2-Teste";
      const nova = "Nova-Hunter2-Teste";
      const outra = "Outra-Hunter2-Teste";
      const loja = { origin: "https://loja.test", username: "maria" };
      yield* cofre.executar({ op: "guardar", ...loja, password: antiga });
      const source = {
        kind: "file",
        content: Buffer.from(
          `url,username,password\n${loja.origin},maria,${nova}\nhttps://b.test,rui,${outra}\n`,
        ).toString("base64"),
      } as const;

      const plano = yield* cofre.planearImportacao({ source });
      if (plano.status !== "ready") return assert.fail("the file was not read");
      assert.strictEqual(plano.added.logins, 1);
      assert.strictEqual(plano.conflicts.length, 1);
      // Looking changes nothing.
      assert.deepStrictEqual((yield* cofre.versoes).entries, []);

      const choices = [{ key: plano.conflicts[0]!.key, choice: "replace" as const }];
      const resultado = yield* cofre.importar({ source, choices });
      assert.deepStrictEqual(resultado, { added: 1, replaced: 1, kept: 0, both: 0, equal: 0 });
      const { entries } = yield* cofre.versoes;
      const versao = entries[0]!.versions[0]!;
      assert.deepStrictEqual(versao.changed, ["password"]);

      yield* cofre.reporVersao({ id: entries[0]!.id, version: versao.version });
      assert.deepStrictEqual(yield* cofre.executar({ op: "paraPreencher", origin: loja.origin }), {
        ok: true,
        valor: { ok: true, entrada: { ...loja, password: antiga } },
      });

      const dito = NodeUtil.inspect([plano, resultado, entries, registos, logs], { depth: 20 });
      for (const valor of [antiga, nova, outra]) assert.notInclude(dito, valor);
    }),
  );
});

it.effect("brings back only what is missing from a vault that was put aside", () => {
  const { correr } = montar();
  return correr((cofre, { baseDir }) =>
    Effect.gen(function* () {
      const loja = { origin: "https://loja.test", username: "maria", password: "Hunter2-Teste" };
      yield* cofre.executar({ op: "guardar", ...loja });
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const pasta = path.join(baseDir, "userdata", "joca-cofre");
      yield* fileSystem.copyFile(
        path.join(pasta, "cofre.bin"),
        path.join(pasta, "cofre.bin.antes-da-reposicao-1"),
      );
      const lista = yield* cofre.executar({ op: "listar" });
      if (!lista.ok) return assert.fail("no list");
      const { entradas } = lista.valor as { entradas: ReadonlyArray<{ id: string }> };
      yield* cofre.executar({ op: "apagar", id: entradas[0]!.id });

      const { copies } = yield* cofre.postosDeLado;
      assert.strictEqual(copies[0]?.entries, 1);
      const source = { kind: "aside", id: copies[0]!.id } as const;
      assert.strictEqual((yield* cofre.importar({ source, choices: [] })).added, 1);
      assert.strictEqual((yield* cofre.importar({ source, choices: [] })).equal, 1);
      // The copy stays on disk.
      assert.strictEqual((yield* cofre.postosDeLado).copies.length, 1);
    }),
  );
});

const doFicheiro = (csv: string) =>
  ({ kind: "file", content: Buffer.from(csv).toString("base64") }) as const;
const loja = { origin: "https://loja.test", username: "maria" };
const preenche = (password: string) => ({
  ok: true as const,
  valor: { ok: true, entrada: { ...loja, password } },
});

it.effect("an account repeated in a file never takes the vault's password out of reach", () => {
  const { correr } = montar();
  return correr((cofre) =>
    Effect.gen(function* () {
      yield* cofre.executar({ op: "guardar", ...loja, password: "Original-Teste" });
      const linhas = Array.from(
        { length: 25 },
        (_, i) => `${loja.origin}/p${i},maria,Nova${i}-Teste`,
      );
      const source = doFicheiro(`url,username,password\n${linhas.join("\n")}\n`);

      const plano = yield* cofre.planearImportacao({ source });
      if (plano.status !== "ready") return assert.fail("the file was not read");
      assert.strictEqual(plano.conflicts.length, 1);
      assert.deepStrictEqual(
        plano.repeated?.map(({ name, lines }) => [name, lines]),
        [["maria", 25]],
      );

      yield* cofre.importar({
        source,
        choices: [
          { key: plano.conflicts[0]!.key, choice: "replace" },
          { key: plano.repeated![0]!.key, choice: "both" },
        ],
      });
      // The last line fills; the other 24 are kept beside it.
      assert.deepStrictEqual(
        yield* cofre.executar({ op: "paraPreencher", origin: loja.origin }),
        preenche("Nova24-Teste"),
      );
      assert.strictEqual((yield* cofre.estado).logins, 25);
      const { entries } = yield* cofre.versoes;
      assert.lengthOf(entries, 1);
      assert.lengthOf(entries[0]!.versions, 1);
      yield* cofre.reporVersao({ id: entries[0]!.id, version: entries[0]!.versions[0]!.version });
      assert.deepStrictEqual(
        yield* cofre.executar({ op: "paraPreencher", origin: loja.origin }),
        preenche("Original-Teste"),
      );
    }),
  );
});

it.effect(
  "one import keeps one old version of each entry, however many times it changes it",
  () => {
    const { correr } = montar();
    return correr((cofre) =>
      Effect.gen(function* () {
        yield* cofre.executar({ op: "guardar", ...loja, password: "Original-Teste" });
        yield* cofre.guardarItem({ kind: "pin", label: "Porta", sites: [], secret: "1111-pin" });
        const login = (key: string, password: string) =>
          ({ tipo: "login", key, ...loja, password }) as const;
        const pin = (key: string, valor: string) =>
          ({ tipo: "item", key, kind: "pin", label: "Porta", sites: [], valor }) as const;
        // As an older app sends them: the same entry twice.
        yield* cofre.executar({
          op: "importarEntradas",
          entradas: [
            login("a", "Velha1-Teste"),
            login("b", "Velha2-Teste"),
            pin("c", "2222-pin"),
            pin("d", "3333-pin"),
          ],
          escolhas: ["a", "b", "c", "d"].map((key) => ({ key, choice: "replace" as const })),
        });
        const { entries } = yield* cofre.versoes;
        assert.deepStrictEqual(
          entries.map(({ versions }) => versions.length),
          [1, 1],
        );
        for (const { id, versions } of entries) {
          yield* cofre.reporVersao({ id, version: versions[0]!.version });
        }
        assert.deepStrictEqual(
          yield* cofre.executar({ op: "paraPreencher", origin: loja.origin }),
          preenche("Original-Teste"),
        );
        const { items } = yield* cofre.itens;
        const provas = yield* cofre.versoes;
        const doPin = provas.entries.find((entrada) => entrada.id === items[0]!.id)!;
        assert.strictEqual(
          new Set(doPin.versions.map(({ version }) => version)).size,
          doPin.versions.length,
        );
      }),
    );
  },
);

it.effect(
  "bringing back from a copy brings the old versions too, and says what did not fit",
  () => {
    const { correr } = montar();
    return correr((cofre, { baseDir }) =>
      Effect.gen(function* () {
        const guardar = (password: string) => cofre.executar({ op: "guardar", ...loja, password });
        for (let i = 0; i < 15; i++) yield* guardar(`Antiga${i}-Teste`);
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const pasta = path.join(baseDir, "userdata", "joca-cofre");
        yield* fileSystem.copyFile(
          path.join(pasta, "cofre.bin"),
          path.join(pasta, "cofre.bin.antes-da-reposicao-1"),
        );
        const source = { kind: "aside", id: "cofre.bin.antes-da-reposicao-1" } as const;
        const lista = yield* cofre.executar({ op: "listar" });
        if (!lista.ok) return assert.fail("no list");
        const { entradas } = lista.valor as { entradas: ReadonlyArray<{ id: string }> };
        yield* cofre.executar({ op: "apagar", id: entradas[0]!.id });

        // Gone from the vault: it comes back with what it was before.
        const volta = yield* cofre.importar({ source, choices: [] });
        assert.strictEqual(volta.added, 1);
        assert.lengthOf((yield* cofre.versoes).entries[0]!.versions, 14);

        // Here again with history of its own: the copy's fills what is left of the 20.
        const outra = yield* cofre.executar({ op: "listar" });
        if (!outra.ok) return assert.fail("no list");
        const { entradas: agora } = outra.valor as { entradas: ReadonlyArray<{ id: string }> };
        yield* cofre.executar({ op: "apagar", id: agora[0]!.id });
        for (let i = 0; i < 12; i++) yield* guardar(`Nova${i}-Teste`);
        const plano = yield* cofre.planearImportacao({ source });
        if (plano.status !== "ready") return assert.fail("the copy was not read");
        assert.strictEqual(plano.conflicts.length, 1);
        const resultado = yield* cofre.importar({
          source,
          choices: [{ key: plano.conflicts[0]!.key, choice: "replace" }],
        });
        // 11 here, plus the one replaced now: 8 of the copy's 14 fit.
        assert.strictEqual(resultado.leftOutVersions, 6);
        const { entries } = yield* cofre.versoes;
        assert.lengthOf(entries[0]!.versions, 20);
      }),
    );
  },
);

it("hides a key however a service sends it back encoded", () => {
  const chave = "sk teste!'()~<a&b>\"/Z";
  const { limpar } = semChave(chave);
  const hex = Buffer.from(chave).toString("hex");
  const formulario = new URLSearchParams({ k: chave }).toString().slice(2);
  const html = chave
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
  const estrita = encodeURIComponent(chave).replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const formas = [
    formulario,
    formulario.toLowerCase(),
    estrita,
    estrita.toLowerCase(),
    encodeURIComponent(chave).toLowerCase(),
    hex,
    hex.toUpperCase(),
    html,
    html.replaceAll("&#39;", "&#x27;"),
  ];
  for (const forma of formas) {
    assert.strictEqual(limpar(`x=${forma}.`), `x=${TAPADO}.`, forma);
  }
});
