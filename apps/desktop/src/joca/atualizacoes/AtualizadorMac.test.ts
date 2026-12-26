// oxlint-disable effecttsgo/node-builtin-import -- o teste prepara ficheiros e hashes reais na pasta temporária.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import {
  criarAtualizadorMac,
  criarAtualizadorMacComAnterior,
  type PedidoDeInstalacao,
} from "./AtualizadorMac.ts";
import { verificarPastasDaCasa } from "./copiaDados.ts";

const FEED = "https://versoes.test/releases/latest";
const ZIP = "Joca-Studio-1.0.1-mac-arm64.zip";
const CONTEUDO = new TextEncoder().encode("o zip da 1.0.1");
const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

interface Cenario {
  readonly feedStatus?: number;
  readonly hashPublicado?: string;
  readonly versaoNoZip?: string;
  /** A pasta de dados da pessoa, quando o teste olha para ela. */
  readonly casa?: string;
}

function preparar(cenario: Cenario = {}) {
  const eventos: Array<readonly [string, unknown]> = [];
  const instalacoes: PedidoDeInstalacao[] = [];
  const apagadas: string[] = [];
  let fechos = 0;
  const release = {
    tag_name: "v1.0.1",
    body: "- Atualizações dentro da app",
    published_at: "2026-11-20T10:00:00Z",
    assets: [ZIP, `${ZIP}.sha256`].map((name) => ({
      name,
      browser_download_url: `https://versoes.test/${name}`,
    })),
  };
  const respostas: Record<string, () => Response> = {
    [FEED]: () =>
      cenario.feedStatus === undefined
        ? Response.json(release)
        : new Response("{}", { status: cenario.feedStatus }),
    [`https://versoes.test/${ZIP}.sha256`]: () =>
      new Response(`${cenario.hashPublicado ?? sha256(CONTEUDO)}  ${ZIP}\n`),
    [`https://versoes.test/${ZIP}`]: () =>
      new Response(CONTEUDO, { headers: { "content-length": String(CONTEUDO.byteLength) } }),
  };
  const pastaDescargas = NodePath.join(
    NodeOS.tmpdir(),
    `joca-atualizador-teste-${NodeCrypto.randomUUID()}`,
  );
  const atualizador = (versaoInstalada: string) =>
    criarAtualizadorMac(dependencias(versaoInstalada));
  const dependencias = (versaoInstalada: string) =>
    ({
      urlVersoes: FEED,
      versaoInstalada,
      arch: "arm64",
      pastaDescargas,
      buscar: async (url) => {
        const resposta = respostas[url];
        if (resposta === undefined) throw new Error(`pedido inesperado: ${url}`);
        return resposta();
      },
      apagar: async (pasta) => {
        apagadas.push(pasta);
        await NodeFSP.rm(pasta, { recursive: true, force: true });
      },
      extrair: async (_zip, destino) => {
        await NodeFSP.mkdir(NodePath.join(destino, "Joca Studio.app"), { recursive: true });
      },
      versaoDaApp: async () => cenario.versaoNoZip ?? "1.0.1",
      verificarDados: async () =>
        cenario.casa === undefined ? [] : verificarPastasDaCasa(cenario.casa),
      lancarAjudante: async (pedido) => {
        instalacoes.push(pedido);
      },
      fechar: Effect.sync(() => {
        fechos += 1;
      }),
    }) satisfies Parameters<typeof criarAtualizadorMac>[0];
  const ouvir = (servico: ReturnType<typeof atualizador>) =>
    Effect.forEach(
      ["update-available", "update-not-available", "download-progress", "update-downloaded"],
      (evento) =>
        servico.on(evento, (dados: unknown) => {
          eventos.push([evento, dados]);
        }),
    );
  return {
    atualizador,
    dependencias,
    ouvir,
    eventos,
    instalacoes,
    apagadas,
    fechos: () => fechos,
    pastaDescargas,
    limpar: Effect.promise(() => NodeFSP.rm(pastaDescargas, { recursive: true, force: true })),
  };
}

const nomes = (eventos: ReadonlyArray<readonly [string, unknown]>) => [
  ...new Set(eventos.map(([evento]) => evento)),
];

describe("AtualizadorMac", () => {
  it.effect("apaga uma descarga anterior com o rm do sistema, nunca com o fs do Electron", () => {
    const t = preparar();
    return Effect.gen(function* () {
      const servico = t.atualizador("1.0.0");
      yield* servico.checkForUpdates(false);
      yield* servico.downloadUpdate;
      assert.deepStrictEqual(t.apagadas, [NodePath.join(t.pastaDescargas, "1.0.1")]);
    }).pipe(Effect.ensuring(t.limpar));
  });

  it.effect.each(["joca", "memoria", "skills", "assistentes"])(
    "não fecha a app quando a pasta %s é uma ligação para um disco que não está lá",
    (nome) => {
      const casa = NodePath.join(NodeOS.tmpdir(), `joca-casa-${NodeCrypto.randomUUID()}`);
      const t = preparar({ casa });
      return Effect.gen(function* () {
        const pasta = NodePath.join(casa, nome);
        yield* Effect.promise(async () => {
          await NodeFSP.mkdir(casa);
          // A junction is the folder link a normal Windows account may create; macOS ignores the type.
          await NodeFSP.symlink(NodePath.join(casa, "disco-desligado"), pasta, "junction");
        });
        const servico = t.atualizador("1.0.0");
        yield* servico.checkForUpdates(false);
        yield* servico.downloadUpdate;

        const falha = yield* Effect.flip(
          servico.quitAndInstall({ isSilent: true, isForceRunAfter: true }),
        );
        assert.strictEqual(
          falha.message,
          `Could not back up your data before updating; nothing was installed. The folder ${pasta} is a link to ${NodePath.join(casa, "disco-desligado")}, which is not available. Connect that disk and try again.`,
        );
        assert.deepStrictEqual(t.instalacoes, []);
        assert.strictEqual(t.fechos(), 0);
      }).pipe(
        Effect.ensuring(t.limpar),
        Effect.ensuring(Effect.promise(() => NodeFSP.rm(casa, { recursive: true, force: true }))),
      );
    },
  );

  it.effect("procura, descarrega com o sha256 certo e lança o ajudante antes de fechar", () => {
    const t = preparar();
    return Effect.gen(function* () {
      const servico = t.atualizador("1.0.0");
      yield* t.ouvir(servico);

      yield* servico.checkForUpdates(false);
      assert.deepStrictEqual(t.eventos[0], [
        "update-available",
        {
          version: "1.0.1",
          releaseNotes: "- Atualizações dentro da app",
          releaseDate: "2026-11-20T10:00:00Z",
        },
      ]);

      yield* servico.downloadUpdate;
      assert.deepStrictEqual(nomes(t.eventos), [
        "update-available",
        "download-progress",
        "update-downloaded",
      ]);
      const zip = yield* Effect.promise(() =>
        NodeFSP.readFile(NodePath.join(t.pastaDescargas, "1.0.1", ZIP)),
      );
      assert.strictEqual(sha256(zip), sha256(CONTEUDO));

      yield* servico.quitAndInstall({ isSilent: true, isForceRunAfter: true });
      assert.deepStrictEqual(t.instalacoes, [
        {
          app: NodePath.join(t.pastaDescargas, "1.0.1", "extraida", "Joca Studio.app"),
          versao: "1.0.1",
        },
      ]);
      assert.strictEqual(t.fechos(), 1);
    }).pipe(Effect.scoped, Effect.ensuring(t.limpar));
  });

  it.effect("não oferece a mesma versão nem descarrega sem uma mais nova", () => {
    const t = preparar();
    return Effect.gen(function* () {
      const servico = t.atualizador("1.0.1");
      yield* t.ouvir(servico);
      yield* servico.checkForUpdates(false);
      assert.deepStrictEqual(nomes(t.eventos), ["update-not-available"]);
      const descarga = yield* Effect.exit(servico.downloadUpdate);
      assert.isTrue(Exit.isFailure(descarga));
    }).pipe(Effect.scoped, Effect.ensuring(t.limpar));
  });

  it.effect("um repo sem versões publicadas é um erro com nome, não «sem atualizações»", () => {
    const t = preparar({ feedStatus: 404 });
    return Effect.gen(function* () {
      const servico = t.atualizador("1.0.0");
      yield* t.ouvir(servico);
      const procura = yield* Effect.flip(servico.checkForUpdates(false));
      assert.strictEqual(procura._tag, "ElectronUpdaterCheckForUpdatesError");
      assert.match(String(procura.cause), /No Joca Studio version has been published yet/);
      assert.deepStrictEqual(t.eventos, []);
    }).pipe(Effect.scoped, Effect.ensuring(t.limpar));
  });

  it.effect("recusa um zip cujo sha256 não confere e não deixa nada para instalar", () => {
    const t = preparar({ hashPublicado: "b".repeat(64) });
    return Effect.gen(function* () {
      const servico = t.atualizador("1.0.0");
      yield* t.ouvir(servico);
      yield* servico.checkForUpdates(false);
      const descarga = yield* Effect.flip(servico.downloadUpdate);
      assert.strictEqual(descarga._tag, "ElectronUpdaterDownloadUpdateError");
      assert.match(String(descarga.cause), /does not match its published SHA-256/);
      assert.notInclude(nomes(t.eventos), "update-downloaded");
      const pasta = yield* Effect.promise(() =>
        NodeFSP.stat(NodePath.join(t.pastaDescargas, "1.0.1")).then(
          () => true,
          () => false,
        ),
      );
      assert.isFalse(pasta);
      const instalacao = yield* Effect.exit(
        servico.quitAndInstall({ isSilent: true, isForceRunAfter: true }),
      );
      assert.isTrue(Exit.isFailure(instalacao));
      assert.strictEqual(t.fechos(), 0);
    }).pipe(Effect.scoped, Effect.ensuring(t.limpar));
  });

  it.effect("recusa um zip com outra versão dentro", () => {
    const t = preparar({ versaoNoZip: "1.0.0" });
    return Effect.gen(function* () {
      const servico = t.atualizador("1.0.0");
      yield* servico.checkForUpdates(false);
      const descarga = yield* Effect.flip(servico.downloadUpdate);
      assert.match(String(descarga.cause), /holds version 1.0.0, not 1.0.1/);
    }).pipe(Effect.scoped, Effect.ensuring(t.limpar));
  });
});

describe("AtualizadorMac a voltar à versão anterior", () => {
  /** A 1.0.1 instalada, com uma app 1.0.0 inventada guardada pelo ajudante. */
  const comGuardada = (copiarDados: () => Promise<unknown>) =>
    Effect.gen(function* () {
      const t = preparar();
      const copias = NodePath.join(t.pastaDescargas, "copias");
      const guardada = NodePath.join(copias, "app-anterior", "Joca Studio.app");
      yield* Effect.promise(() => NodeFSP.mkdir(guardada, { recursive: true }));
      const copiadas: Array<readonly [string, string]> = [];
      const mac = criarAtualizadorMacComAnterior(
        { ...t.dependencias("1.0.1"), versaoDaApp: async () => "1.0.0" },
        {
          copias,
          copiarDados,
          copiarApp: async (de, para) => {
            copiadas.push([de, para]);
          },
        },
      );
      yield* t.ouvir(mac.atualizador);
      return { t, mac, guardada, copiadas };
    });

  it.effect("instala uma cópia da app guardada, e nada mais novo a substitui", () =>
    Effect.gen(function* () {
      const { t, mac, guardada, copiadas } = yield* comGuardada(async () => undefined);
      assert.strictEqual(yield* mac.anterior.origem("1.0.0"), "saved");

      yield* mac.anterior.preparar("1.0.0");
      yield* mac.atualizador.checkForUpdates(false);
      yield* mac.atualizador.quitAndInstall({ isSilent: true, isForceRunAfter: true });

      const app = NodePath.join(t.pastaDescargas, "1.0.0", "extraida", "Joca Studio.app");
      assert.deepStrictEqual(copiadas, [[guardada, app]]);
      assert.deepStrictEqual(nomes(t.eventos), ["update-downloaded"]);
      assert.deepStrictEqual(t.instalacoes, [{ app, versao: "1.0.0" }]);
      yield* t.limpar;
    }),
  );

  it.effect("não volta quando a cópia dos dados falha", () =>
    Effect.gen(function* () {
      const { t, mac, copiadas } = yield* comGuardada(async () => {
        throw new Error("disk full");
      });

      const falha = yield* Effect.flip(mac.anterior.preparar("1.0.0"));

      assert.deepStrictEqual([falha.razao, falha.detalhe], ["backup", "disk full"]);
      assert.deepStrictEqual(copiadas, []);
      assert.deepStrictEqual(t.eventos, []);
      yield* t.limpar;
    }),
  );
});
