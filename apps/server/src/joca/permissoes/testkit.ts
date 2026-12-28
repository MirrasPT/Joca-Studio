/** Both systems that ask the owner, over a real database and folder. */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Which way this system writes a path.
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";

import { type AssistantId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaRegisto from "../assistente/reg/registo/JocaRegisto.ts";
import * as Regras from "../assistente/reg/regras/JocaRegras.ts";
import {
  JocaRegisto as Registo,
  JocaRegras,
  type PedidoAoTravao,
} from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { comAssistenteDeTeste, comFioDeTeste } from "../assistentes/testkit.ts";
import { abrirInteiros } from "../avisos/inteiros.ts";
import { definirRegraDoGithub, type RegraDoGithub } from "../github/regraRegisto.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";

export const by = "session-1";
export const DEV = NodePath.sep === "\\" ? "C:/Users/dev" : "/Users/dev";
export const loja = ProjectId.make("project:loja");
export const normal = ThreadId.make("thread:normal");

export const bash = (threadId: ThreadId, command: string): PedidoAoTravao => ({
  threadId,
  superficie: "claude",
  ferramenta: "Bash",
  argumentos: { command },
});
export const email = (threadId: ThreadId, to: string, assunto = "Oi") =>
  bash(threadId, `gws gmail +send --to ${to} --subject ${assunto}`);

export const enviados: Array<string> = [];
const servicos = (baseDir: string) =>
  Regras.layer.pipe(
    Layer.provideMerge(JocaPermissoes.layer),
    Layer.provideMerge(JocaAssistentes.layer),
    Layer.provideMerge(Layer.mergeAll(JocaAvisos.layer, JocaRegisto.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        ServerSettings.layerTest({
          jocaPerson: {
            language: { value: '"pt-PT"', revision: 1, updatedAt: "2026-12-01T00:00:00.000Z" },
          },
        }),
        ServerSecretStore.layer,
        // No Firebase account in the empty folder, so no notice is ever pushed.
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.die("no HTTP here")),
        ),
        Layer.succeed(ProjectService.ProjectService, {
          getByWorkspaceRoot: () => Effect.succeedSome({ id: loja }),
        } as never),
        Layer.succeed(ThreadManagementService.ThreadManagementService, {
          getThreadShell: (id: ThreadId) =>
            Effect.succeed({ ...liveThreadShell(id), projectId: loja }),
          sendToThread: ({ text }: { readonly text: string }) =>
            Effect.sync(() => void enviados.push(text)),
        } as never),
        Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make("env-dev")),
        }),
      ),
    ),
    Layer.provideMerge(
      Layer.merge(SecureRandom.layerWebCrypto, ServerConfig.layerTest(baseDir, baseDir)),
    ),
  );

/** The server over one database and folder; `arrancar` again is what a restart leaves. */
export const montar = Effect.gen(function* () {
  yield* TestClock.setTime(Date.parse("2026-12-20T12:00:00.000Z"));
  enviados.length = 0;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      definirRegraDoGithub({
        // Standing in for the branches of a real repository: only `main` is the owner's.
        avaliar: ({ argumentos }: PedidoAoTravao) =>
          Effect.succeed(
            /push origin main/u.test(String((argumentos as { command?: unknown }).command))
              ? { tipo: "publish", descricao: "Enviar para o branch principal «main»" }
              : null,
          ),
        recusa: () => Effect.succeed(null),
        avaliarEnvio: () => Effect.succeed(null),
        deixarPassar: () => Effect.void,
      } as unknown as RegraDoGithub),
    ),
    () => Effect.sync(() => definirRegraDoGithub(undefined)),
  );
  const fileSystem = yield* FileSystem.FileSystem;
  const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-sempre-" });
  const base = yield* Layer.build(Layer.fresh(Sqlite.layerMemory));
  const arrancar = Layer.build(Layer.fresh(servicos(baseDir))).pipe(
    Effect.provide(base),
    Effect.map((contexto) => {
      const permissoes = Context.get(contexto, JocaPermissoes.JocaPermissoes);
      return {
        permissoes,
        regras: Context.get(contexto, JocaRegras),
        avisos: Context.get(contexto, JocaAvisos.JocaAvisos),
        registo: Context.get(contexto, Registo),
        tag: (pedido: PedidoAoTravao) =>
          permissoes.avaliar(pedido).pipe(Effect.map(({ _tag }) => _tag)),
        /** Answers the request a chat has open, once its card showed all of it. */
        responder: Effect.fnUntraced(function* (
          threadId: ThreadId,
          decision: "once" | "chat" | "decline",
        ) {
          const { requests } = yield* permissoes.ler();
          const pedido = requests.findLast((um) => um.threadId === threadId)!;
          const inteiros = yield* abrirInteiros;
          const lido = yield* inteiros.mostrar(pedido.id, by);
          yield* permissoes.decidir({
            requestId: pedido.id,
            decision,
            by,
            aparelho: by,
            ...(lido === null ? {} : { proof: lido.proof }),
          });
          return pedido;
        }, Effect.provide(contexto)),
      };
    }),
  );
  const { a, bot } = yield* Effect.gen(function* () {
    const a = yield* comAssistenteDeTeste("a", { name: "Bia" });
    const bot = yield* comBot(a.assistantId);
    yield* comFioDeTeste({ threadId: normal, projectId: loja });
    return { a, bot };
  }).pipe(Effect.provide(base));

  /** A folder of a project: where it is, and how to write in it. */
  const pastaCom = Effect.fnUntraced(function* (ficheiros: Record<string, string>) {
    const pasta = (yield* fileSystem.makeTempDirectoryScoped({
      directory: import.meta.dirname,
      prefix: ".tmp-joca-",
    })).replaceAll("\\", "/");
    const escrever = (nome: string, texto: string) =>
      fileSystem.writeFileString(`${pasta}/${nome}`, texto);
    for (const [nome, texto] of Object.entries(ficheiros)) yield* escrever(nome, texto);
    return { pasta, escrever };
  });
  return { base, arrancar, chat: a.mainThreadId, assistantId: a.assistantId, bot, pastaCom };
});

const comBot = (assistantId: AssistantId) =>
  comFioDeTeste({
    threadId: ThreadId.make("thread:bot"),
    projectId: loja,
    bot: {
      launcher: { environmentId: null, threadId: ThreadId.make("thread:lancador") },
      assistantId,
      assistantEnvironmentId: null,
      launchedAt: "2026-12-01T09:00:00.000Z",
      promotedAt: null,
      promotedBy: null,
    },
  });

export const comPlataforma = <A, E>(
  effect: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof NodeServices.layer>>,
) => effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));
