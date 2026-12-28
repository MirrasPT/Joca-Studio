/** Two machines, each with its own database, that talk over a real link: real sockets, real clock. */
import { NodeHttpServer } from "@effect/platform-node";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type EnvironmentId,
  JOCA_PERMISSION_PEER_ROUTE,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientRequest } from "effect/http";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../../peer/PeerLinks.testkit.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaRegisto from "../assistente/reg/registo/JocaRegisto.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { comAssistenteDeTeste, comFioDeTeste } from "../assistentes/testkit.ts";
import * as CasaHttp from "./casaHttp.ts";
import * as CasaLonge from "./casaLongeLayer.ts";
import { MOTIVO_SUSPENSO } from "./frases.ts";
import * as JocaPermissoes from "./JocaPermissoes.ts";

const vps = descriptorOf("environment-vps", "VPS");
const windows = descriptorOf("environment-windows", "Windows");
const fio = ThreadId.make("thread:bot");

const apagar: PedidoAoTravao = {
  threadId: fio,
  superficie: "claude",
  ferramenta: "Bash",
  argumentos: { command: "rm -rf ../velha && git push origin main" },
};

/** One machine's permissions, on a database of its own. */
const maquina = Effect.fnUntraced(function* (environmentId: EnvironmentId) {
  const fileSystem = yield* FileSystem.FileSystem;
  const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-casa-longe-" });
  const contexto = yield* Layer.build(
    Layer.fresh(
      JocaPermissoes.layer.pipe(
        Layer.provideMerge(JocaAssistentes.layer),
        Layer.provideMerge(Layer.mergeAll(JocaAvisos.layer, JocaRegisto.layer)),
        Layer.provideMerge(
          Layer.mergeAll(
            ServerSettings.layerTest(),
            ServerSecretStore.layer,
            // No Firebase account in the empty folder, so no notice is ever pushed.
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("no HTTP here")),
            ),
            Layer.succeed(ThreadManagementService.ThreadManagementService, {
              getThreadShell: (id: ThreadId) => Effect.succeed(liveThreadShell(id)),
              getShellSnapshot: () => Effect.succeed({ threads: [] }),
            } as never),
            Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
              getEnvironmentId: Effect.succeed(environmentId),
            }),
          ),
        ),
        Layer.provideMerge(
          Layer.mergeAll(
            SecureRandom.layerWebCrypto,
            ServerConfig.layerTest(baseDir, baseDir),
            Sqlite.layerMemory,
          ),
        ),
      ),
    ),
  );
  return { contexto, permissoes: Context.get(contexto, JocaPermissoes.JocaPermissoes) };
});

/**
 * JOCA lives on the VPS and has a bot on Windows. `rota: false` is a VPS from before this route;
 * `desligar` closes its socket, as a machine that went off.
 */
const montar = Effect.fnUntraced(function* ({ rota = true, ligar = true } = {}) {
  const casa = yield* maquina(vps.environmentId);
  const daqui = yield* maquina(windows.environmentId);
  const joca = yield* comAssistenteDeTeste("joca", { name: "JOCA" }).pipe(
    Effect.provide(casa.contexto),
  );
  yield* comFioDeTeste({
    threadId: fio,
    projectId: ProjectId.make("project:loja"),
    bot: {
      launcher: { environmentId: vps.environmentId, threadId: joca.mainThreadId },
      assistantId: joca.assistantId,
      assistantEnvironmentId: vps.environmentId,
      launchedAt: "2026-12-01T09:00:00.000Z",
      promotedAt: null,
      promotedBy: null,
    },
  }).pipe(Effect.provide(daqui.contexto));

  const vida = yield* Scope.fork(yield* Effect.scope);
  const servidor = yield* Layer.build(NodeHttpServer.layerTest).pipe(Scope.provide(vida));
  const servida = yield* servePeer(
    vps,
    Layer.empty,
    rota
      ? CasaHttp.layer.pipe(
          Layer.provide(Layer.succeed(JocaPermissoes.JocaPermissoes, casa.permissoes)),
        )
      : Layer.empty,
  ).pipe(Effect.provide(servidor), Scope.provide(vida));
  const ligacoes = yield* Layer.build(
    CasaLonge.layer.pipe(
      Layer.provideMerge(layerLinkingEnvironment(windows)),
      Layer.provideMerge(FetchHttpClient.layer),
    ),
  );
  const links = Context.get(ligacoes, PeerLinks.PeerLinks);
  if (ligar) yield* linkTo(links, servida);
  return { casa, daqui, joca, servida, links, desligar: Scope.close(vida, Exit.void) };
});

const plataforma = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const comPlataforma = <A, E>(
  effect: Effect.Effect<A, E, Scope.Scope | Layer.Success<typeof plataforma>>,
) => effect.pipe(Effect.scoped, Effect.provide(plataforma));

it.live("a bot goes ahead whatever its assistant's machine is: on, off, unlinked or older", () =>
  comPlataforma(
    Effect.gen(function* () {
      const ligada = yield* montar();
      assert.equal((yield* ligada.daqui.permissoes.avaliar(apagar))._tag, "Fora");

      const desligada = yield* montar();
      yield* desligada.desligar;
      assert.equal((yield* desligada.daqui.permissoes.avaliar(apagar))._tag, "Fora");

      const semLigacao = yield* montar({ ligar: false });
      assert.equal((yield* semLigacao.daqui.permissoes.avaliar(apagar))._tag, "Fora");

      const antiga = yield* montar({ rota: false });
      assert.equal((yield* antiga.daqui.permissoes.avaliar(apagar))._tag, "Fora");
    }),
  ),
);

it.live("«Stop everything» at home also stops its bot here", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { casa, daqui } = yield* montar();
      yield* casa.permissoes.suspender(true, "owner");
      assert.deepEqual(yield* daqui.permissoes.avaliar(apagar), {
        _tag: "Bloquear",
        motivo: MOTIVO_SUSPENSO,
      });
    }),
  ),
);

it.live("only a link's session is answered, and only for its own machine", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { joca, links, servida } = yield* montar();
      const { token } = yield* links.resolve(vps.environmentId);
      const cliente = yield* HttpClient.HttpClient;
      const perguntar = (headers: Record<string, string>, environmentId: string) =>
        cliente
          .execute(
            HttpClientRequest.post(`${servida.url}${JOCA_PERMISSION_PEER_ROUTE}`).pipe(
              HttpClientRequest.setHeaders(headers),
              HttpClientRequest.bodyJsonUnsafe({
                op: "read",
                environmentId,
                assistantId: joca.assistantId,
                contacts: [],
              }),
            ),
          )
          .pipe(Effect.map(({ status }) => status));
      const authorization = `Bearer ${token}`;
      assert.equal(yield* perguntar({ authorization }, windows.environmentId), 200);
      assert.equal(yield* perguntar({ authorization }, "environment-outra"), 403);
      assert.equal(yield* perguntar({}, windows.environmentId), 401);
      assert.equal(
        yield* perguntar({ authorization, origin: "https://x.test" }, windows.environmentId),
        403,
      );
    }).pipe(Effect.provide(FetchHttpClient.layer)),
  ),
);
