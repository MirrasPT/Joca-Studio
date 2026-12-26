// oxlint-disable effecttsgo/node-builtin-import -- Real folders and SQLite files for the backup tests.
// Joca Studio — uma máquina inteira de teste (cofre, cópias, pastas reais) e a ligação entre duas.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, type JocaNotice, type JocaVaultProofAction } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";

import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import { runMigrations } from "../../persistence/Migrations.ts";
import { JocaRegisto } from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../assistente/rotinas/tipos.ts";
import * as JocaCofreLayer from "../cofre/JocaCofre.ts";
import { abrirCom, novaChaveDePares, selarPara } from "../cofre/cifra.ts";
import { atenderLigacao } from "../cofre/paresHandlers.ts";
import { assinarPedido, identidadeDe, novaChaveDeMaquina } from "../cofre/pedidos.ts";
import { chaveDeTeste, parDeTeste } from "../cofre/testkit.ts";
import { JocaCofre } from "../cofre/tipos.ts";
import * as JocaCopiasLayer from "./JocaCopias.ts";

export interface MaquinaDeTeste {
  readonly id: EnvironmentId;
  readonly baseDir: string;
  readonly cofre: JocaCofre["Service"];
  readonly copias: JocaCopiasLayer.JocaCopias["Service"];
  readonly avisos: Array<AvisoNovo & { status: string }>;
  readonly provar: (
    action: JocaVaultProofAction,
    target?: string,
  ) => Effect.Effect<{ challengeId: string; deviceId: string; signature: string }>;
}

/** What the link does with one call: deliver it, lose the request, or lose the answer. */
export type Corte = "nada" | "pedido" | "resposta";

/** What the disk does with one change: make it, fail it, or never get there because the app went down. */
export type Disco = "nada" | "falha" | "cai";

/** What a request on the link asks, when that is not sealed. */
export const opDe = (args: Record<string, unknown>): string | undefined =>
  typeof args.signed === "string"
    ? JSON.parse(JSON.parse(args.signed.slice(87)).pedido).op
    : undefined;

const emJson = (valor: unknown) => JSON.stringify(valor);
const deJson = (texto: string): unknown => JSON.parse(texto);

export const fazerRede = () => {
  const maquinas = new Map<EnvironmentId, MaquinaDeTeste>();
  const logs: Array<string> = [];
  const segredos = new Map<
    EnvironmentId,
    { chave: Uint8Array; par: ReturnType<typeof parDeTeste> }
  >();
  const rede = {
    maquinas,
    /** Everything any machine logged. */
    logs,
    /** Every call that went out on a link. */
    /** Links someone removed. */
    desligadas: new Set<EnvironmentId>(),
    /** What a link is called; without one, the machine's id. */
    nomes: new Map<EnvironmentId, string>(),
    chamadas: [] as Array<{ readonly para: EnvironmentId; readonly args: Record<string, unknown> }>,
    cortar: (_args: Record<string, unknown>): Corte => "nada",
    /** Asked before each change a machine makes on its disk. */
    disco: (_quem: EnvironmentId): Disco => "nada",
  };

  const discoDe = (quem: EnvironmentId) =>
    Layer.effect(
      FileSystem.FileSystem,
      Effect.gen(function* () {
        const real = yield* FileSystem.FileSystem;
        const antes = Effect.suspend(() => {
          const disco = rede.disco(quem);
          if (disco === "nada") return Effect.void;
          if (disco === "cai") return Effect.die("the app went down");
          return Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "test",
            }),
          );
        });
        return FileSystem.FileSystem.of({
          ...real,
          open: Effect.fn("DiscoDeTeste.open")(function* (caminho, opcoes) {
            if (opcoes?.flag === "wx") yield* antes;
            return yield* real.open(caminho, opcoes);
          }),
          rename: Effect.fn("DiscoDeTeste.rename")(function* (de, para) {
            yield* antes;
            yield* real.rename(de, para);
          }),
          remove: Effect.fn("DiscoDeTeste.remove")(function* (caminho, opcoes) {
            yield* antes;
            yield* real.remove(caminho, opcoes);
          }),
        });
      }),
    ).pipe(Layer.provide(NodeServices.layer));

  /** One call as it arrives at `alvo`, from any full-access link. */
  const entregar = (alvo: MaquinaDeTeste, args: Record<string, unknown>) =>
    atenderLigacao(alvo.cofre, { environmentId: alvo.id, soLe: false }, args);

  /** Another linked machine that does as it likes, with a key of its own. */
  const intruso = () => {
    const identidade = identidadeDe(novaChaveDeMaquina());
    const resposta = novaChaveDePares();
    const pedir = Effect.fn("RedeDeTeste.intruso")(function* (
      alvo: MaquinaDeTeste,
      tipo: "cofre" | "mudanca" | "copia",
      pedido: Record<string, unknown>,
    ) {
      const ola = yield* alvo.cofre.cumprimentar(tipo === "cofre");
      const assinado = assinarPedido(identidade, {
        saudacao: { sessao: ola.session, desvioMs: 0 },
        agoraMs: ola.now,
        destino: alvo.id,
        tipo,
        pedido: emJson(pedido),
        cofreId: ola.vaultId ?? null,
        replyKey: tipo === "cofre" ? resposta.publicaSpki : null,
      });
      const args =
        tipo === "cofre" ? { envelope: selarPara(ola.publicKey!, assinado) } : { signed: assinado };
      const { backup, envelope, move } = yield* entregar(alvo, args);
      return (
        envelope === undefined
          ? (move ?? backup)
          : deJson(abrirCom(resposta.privadaPkcs8, envelope))
      ) as Record<string, unknown>;
    });
    return { impressao: identidade.impressao, pedir };
  };

  const peer = PeerMcpClient.PeerMcpClient.of({
    call: Effect.fn("RedeDeTeste.call")(function* (input) {
      rede.chamadas.push({ para: input.environmentId, args: input.arguments });
      const corte = rede.cortar(input.arguments);
      const alvo = maquinas.get(input.environmentId);
      if (corte === "pedido" || alvo === undefined || rede.desligadas.has(alvo.id))
        return yield* Effect.die("link down");
      const resposta = yield* entregar(alvo, input.arguments);
      if (corte === "resposta") return yield* Effect.die("link down");
      return resposta as never;
    }),
  });

  /** Starts a machine on that folder; again on the same folder is a restart. */
  const ligar = Effect.fn("RedeDeTeste.ligar")(function* (
    nome: string,
    baseDir: string,
    language: "pt" | "en" = "pt",
  ) {
    const id = EnvironmentId.make(`env-${nome}`);
    const { chave, par } = segredos.get(id) ?? { chave: chaveDeTeste(), par: parDeTeste() };
    segredos.set(id, { chave, par });
    const avisos: MaquinaDeTeste["avisos"] = [];
    const servicos = Layer.mergeAll(
      Layer.effect(
        ServerConfig.ServerConfig,
        Effect.service(ServerConfig.ServerConfig).pipe(
          Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
          Effect.map((base) => ({
            ...base,
            jocaCofre: {
              chave: Redacted.make(chave),
              aprovador: { id: `pc-${nome}`, publicKeyJwk: par.jwk },
            },
          })),
        ),
      ),
      SecureRandom.layerWebCrypto,
      ServerSettings.layerTest({
        jocaPerson: {
          language: {
            value: emJson(language),
            revision: 1,
            updatedAt: "2026-12-01T00:00:00.000Z",
          },
        },
      }),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(id),
        getDescriptor: Effect.succeed({ environmentId: id, label: nome } as never),
      }),
      Layer.mock(JocaAvisos.JocaAvisos)({
        criar: (novo) =>
          Effect.sync(() => {
            avisos.push({ ...novo, status: "open" });
            return { id: novo.chave ?? `aviso-${avisos.length - 1}` } as JocaNotice;
          }),
        atualizar: (avisoId, mudar) =>
          Effect.sync(() => {
            const aviso =
              avisos.findLast(({ chave }) => chave === avisoId) ??
              avisos[Number(avisoId.slice("aviso-".length))];
            if (aviso !== undefined) {
              aviso.status = mudar({ status: "open" } as JocaNotice).status;
            }
            return {} as JocaNotice;
          }),
      }),
      Layer.mock(JocaRegisto)({
        registar: (entrada) => Effect.sync(() => void logs.push(NodeUtil.inspect(entrada))),
      }),
      Layer.mock(PeerLinks.PeerLinks)({
        names: Effect.sync(() =>
          [...segredos.keys()]
            .filter((outra) => outra !== id && !rede.desligadas.has(outra))
            .map((environmentId) => ({
              environmentId,
              label: rede.nomes.get(environmentId) ?? environmentId,
            })),
        ) as never,
        get: (environmentId) =>
          Effect.sync(() =>
            rede.desligadas.has(environmentId)
              ? Option.none()
              : Option.some({ environmentId } as never),
          ),
      }),
      Layer.succeed(PeerMcpClient.PeerMcpClient, peer),
    );
    const capturar = Logger.layer(
      [Logger.make(({ message }) => void logs.push(NodeUtil.inspect(message, { depth: 8 })))],
      { mergeWithExisting: false },
    );
    const { cofre, copias } = yield* Effect.all({
      cofre: Effect.service(JocaCofre),
      copias: Effect.service(JocaCopiasLayer.JocaCopias),
    }).pipe(
      Effect.provide(
        JocaCopiasLayer.layer.pipe(
          Layer.provideMerge(JocaCofreLayer.layer),
          Layer.provide(servicos),
          Layer.provideMerge(discoDe(id)),
          Layer.provideMerge(NodeServices.layer),
          Layer.provideMerge(capturar),
        ),
      ),
      Effect.scoped,
      Effect.orDie,
    );
    const maquina: MaquinaDeTeste = {
      id,
      baseDir,
      cofre,
      copias,
      avisos,
      provar: (action, target = "") =>
        cofre.pedirProva({ action, target }).pipe(
          Effect.map(({ challenge, challengeId }) => ({
            challengeId,
            deviceId: `pc-${nome}`,
            signature: par.assinar(challenge),
          })),
          Effect.orDie,
        ),
    };
    maquinas.set(id, maquina);
    return maquina;
  });

  return Object.assign(rede, { ligar, entregar, intruso });
};

export const dbDe = (baseDir: string) => NodePath.join(baseDir, "userdata", "statev2.sqlite");

/** The owner tells `para` to expect the vault of `de`, and then moves it. */
export const mudarDeCasa = Effect.fn("mudarDeCasa")(function* (
  de: MaquinaDeTeste,
  para: MaquinaDeTeste,
  opcoes?: { readonly semOrdem?: boolean },
) {
  const { machineKey, vaultId } = yield* de.cofre.estado;
  const moveId = NodeCrypto.randomBytes(32).toString("hex");
  if (opcoes?.semOrdem !== true) {
    yield* para.cofre.esperarMudanca({ moveId, vaultId: vaultId!, fromKey: machineKey! });
  }
  return yield* de.cofre
    .mudar({
      destinationId: para.id,
      expectedVaultId: vaultId!,
      moveId,
      proof: yield* de.provar("move", para.id),
    })
    .pipe(Effect.result);
});

/** An app database with this machine's name in it. */
export const criarBase = Effect.fn("criarBase")(function* (baseDir: string, dono: string) {
  yield* Effect.promise(() =>
    NodeFSP.mkdir(NodePath.join(baseDir, "userdata", "attachments"), { recursive: true }),
  );
  yield* runMigrations().pipe(
    Effect.provide(NodeSqliteClient.layer({ filename: dbDe(baseDir) })),
    Effect.orDie,
  );
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir));
  db.exec(`CREATE TABLE teste (dono TEXT); INSERT INTO teste VALUES ('${dono}')`);
  db.close();
});

export const donoDaBase = (baseDir: string) => {
  const db = new NodeSqlite.DatabaseSync(dbDe(baseDir), { readOnly: true });
  try {
    return db.prepare("SELECT dono FROM teste").get()?.dono;
  } finally {
    db.close();
  }
};

/** Every byte under a folder, to look for secrets by value. */
export const tudoEm = async (pasta: string): Promise<string> => {
  const partes: Array<string> = [];
  for (const entrada of await NodeFSP.readdir(pasta, { recursive: true, withFileTypes: true })) {
    partes.push(entrada.name);
    if (entrada.isFile()) {
      partes.push(
        await NodeFSP.readFile(NodePath.join(entrada.parentPath, entrada.name), "latin1"),
      );
    }
  }
  return partes.join("\n");
};
