// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous signature inside a pure helper.
import * as NodeCrypto from "node:crypto";

import { ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveNodeExecutable } from "@t3tools/shared/nodeRuntime";
import { resolveCommandPaths } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import { getHttpMcpEndpointHost } from "../../mcp/McpSessionRegistry.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { type BarreiraDesligada, definirBarreiraDoGit } from "./barreiraRegisto.ts";
import { regraDoGithub } from "./regraRegisto.ts";

const CAMINHO = "/joca/git-envio";
const VARIAVEL = "JOCA_GIT_ENVIO";
const NOME = "joca-envio";
const SEM_RESPOSTA =
  "Não consegui ver a regra do GitHub deste projeto, por isso este envio não corre. Diz isto à pessoa.";

/** Runs in the agent's process tree, under whatever Node this server has. No answer is a no. */
const GANCHO = `import { execFileSync } from "node:child_process";
import http from "node:http";
import path from "node:path";
const nao = (motivo) => { process.stderr.write("[Joca Studio] " + motivo + "\\n"); process.exit(1); };
const [endereco, chave] = (process.env.${VARIAVEL} ?? "").split("|");
if (!endereco || !chave) nao("Este envio não conseguiu falar com a app, por isso não corre.");
let texto = "";
for await (const parte of process.stdin) texto += parte;
const refs = texto.split("\\n").filter(Boolean).map((linha) => {
  const [de, versao, para, antes] = linha.split(" ");
  return { de, versao, para, antes };
});
if (refs.length > 0) {
  const { env } = process;
  const onde = path.join(process.cwd(), env.GIT_PREFIX ?? "");
  const dir = env.GIT_DIR ? path.resolve(env.GIT_DIR) : "";
  let ssh = env.GIT_SSH_COMMAND || "";
  if (!ssh) try { ssh = execFileSync("git", ["config", "--get", "core.sshCommand"], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).toString().trim(); } catch {}
  ssh ||= env.GIT_SSH || "";
  // Claude gives this one to its hooks, never to its commands.
  const gancho = Boolean(env.CLAUDE_PROJECT_DIR);
  const corpo = JSON.stringify({ chave, pasta: process.cwd(), onde, dir, remoto: process.argv[2] ?? "", url: process.argv[3] ?? "", ssh, gancho, refs });
  const pedido = http.request(endereco, { method: "POST", agent: new http.Agent(), timeout: 60000, headers: { "content-type": "application/json" } }, async (resposta) => {
    let lido = "";
    for await (const parte of resposta) lido += parte;
    let decisao;
    try { decisao = JSON.parse(lido); } catch {}
    if (resposta.statusCode === 200 && decisao?.passa === true) process.exit(0);
    nao(decisao?.motivo ?? "A app não respondeu a este envio, por isso ele não corre.");
  });
  pedido.on("timeout", () => pedido.destroy(new Error("timeout")));
  pedido.on("error", () => nao("A app não respondeu a este envio, por isso ele não corre."));
  pedido.end(corpo);
}
`;

const Pergunta = Schema.Struct({
  chave: Schema.String,
  pasta: Schema.String,
  onde: Schema.String,
  dir: Schema.String,
  remoto: Schema.String,
  url: Schema.String,
  ssh: Schema.String,
  gancho: Schema.Boolean,
  refs: Schema.Array(
    Schema.Struct({
      de: Schema.String,
      versao: Schema.String,
      para: Schema.String,
      antes: Schema.String,
    }),
  ),
});

const decodePergunta = Schema.decodeUnknownEffect(Pergunta);

const entreAspas = (texto: string) => `'${texto.replaceAll("'", "'\"'\"'")}'`;

const make = () => {
  // One per run of the server: the agents' processes do not outlive it.
  const segredo = NodeCrypto.randomBytes(32);
  const assinar = (threadId: string) =>
    NodeCrypto.createHmac("sha256", segredo).update(threadId).digest("hex");
  const deQuem = (chave: string): ThreadId | null => {
    const corte = chave.lastIndexOf(".");
    const threadId = chave.slice(0, corte);
    const [dada, certa] = [Buffer.from(chave.slice(corte + 1)), Buffer.from(assinar(threadId))];
    return dada.length === certa.length && NodeCrypto.timingSafeEqual(dada, certa)
      ? ThreadId.make(threadId)
      : null;
  };

  const ligar = Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const git = yield* VcsProcess.VcsProcess;
    const { address } = yield* HttpServer.HttpServer;
    if (!NetAddress.isInetAddress(address)) return;
    const pasta = path.join(stateDir, "joca-git");
    yield* fileSystem.makeDirectory(pasta, { recursive: true });
    // Git lists its hooks only inside a repository.
    const vazio = path.join(pasta, "vazio");
    yield* git.run({
      operation: "joca.github.hooks",
      command: "git",
      args: ["init", "--quiet", vazio],
      cwd: pasta,
    });
    const ambienteDaApp = yield* HostProcess.Environment;
    const contexto = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
    const pathDeAgora = () => ambienteDaApp.PATH ?? ambienteDaApp.Path ?? "";
    // An older Git ignores hooks named in its settings. An agent may run any Git of the path, so
    // with one of those there the text of the commands keeps deciding alone.
    const ver = Effect.gen(function* () {
      for (const command of yield* resolveCommandPaths("git", { until: () => false })) {
        const correr = (args: ReadonlyArray<string>) =>
          git
            .run({
              operation: "joca.github.hooks",
              command,
              args,
              cwd: vazio,
              allowNonZeroExit: true,
            })
            .pipe(Effect.map(({ stdout }) => stdout.trim()));
        const lista = yield* correr([
          "-c",
          `hook.${NOME}.event=pre-push`,
          "-c",
          `hook.${NOME}.command=true`,
          "hook",
          "list",
          "pre-push",
        ]);
        if (lista.split(/\r?\n/u).includes(NOME)) continue;
        const versao = /\d+(?:\.\d+)+/u.exec(yield* correr(["--version"]))?.[0] ?? null;
        yield* Effect.logInfo("A Git of the path has no hooks in its settings.", {
          command,
          versao,
        });
        return { versao };
      }
      return null;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The Gits of the path could not be checked", { cause }).pipe(
          Effect.as({ versao: null }),
        ),
      ),
      Effect.provideContext(contexto),
      Effect.provideService(HostProcess.Environment, ambienteDaApp),
    );
    let visto: { readonly path: string; readonly desligada: BarreiraDesligada | null } | null =
      null;
    const umDeCadaVez = yield* Semaphore.make(1);
    // The app reads the person's own path again while it runs, and another Git may come with it.
    const estado = (deNovo: boolean) =>
      umDeCadaVez.withPermits(1)(
        Effect.gen(function* () {
          const path = pathDeAgora();
          if (visto?.path === path && !(deNovo && visto.desligada !== null)) return visto.desligada;
          const desligada = yield* ver;
          visto = { path, desligada };
          return desligada;
        }),
      );
    const node = yield* resolveNodeExecutable("Git push check");
    const guiao = path.join(pasta, "envio.mjs");
    yield* fileSystem.writeFileString(guiao, GANCHO);
    const comBarras = (caminho: string) => entreAspas(caminho.replaceAll("\\", "/"));
    const definicoes = [
      [`hook.${NOME}.event`, "pre-push"],
      [`hook.${NOME}.command`, `ELECTRON_RUN_AS_NODE=1 ${comBarras(node)} ${comBarras(guiao)}`],
      // The project's own settings are read before these, so they cannot turn it off.
      [`hook.${NOME}.enabled`, "true"],
    ] as const;
    const herdadas = Number((yield* HostProcess.Environment).GIT_CONFIG_COUNT ?? 0);
    const primeira = Number.isInteger(herdadas) && herdadas > 0 ? herdadas : 0;
    const endereco = `http://${getHttpMcpEndpointHost(address.address)}:${address.port}${CAMINHO}`;
    const vigiados = new Set<ThreadId>();
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        definirBarreiraDoGit({
          vigia: (threadId) =>
            vigiados.has(threadId)
              ? estado(false).pipe(Effect.map((desligada) => desligada === null))
              : Effect.succeed(false),
          desligada: estado(true),
          ambiente: (threadId) => {
            vigiados.add(threadId);
            return Object.fromEntries(
              [
                ["GIT_CONFIG_COUNT", String(primeira + definicoes.length)],
                ...definicoes.flatMap(([nome, valor], indice) => [
                  [`GIT_CONFIG_KEY_${primeira + indice}`, nome],
                  [`GIT_CONFIG_VALUE_${primeira + indice}`, valor],
                ]),
                [VARIAVEL, `${endereco}|${threadId}.${assinar(threadId)}`],
              ].map(([nome, valor]) => [nome!, Redacted.make(valor!)]),
            );
          },
        }),
      ),
      () => Effect.sync(() => definirBarreiraDoGit(undefined)),
    );
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Git's own push check could not start; pushes are only read", { cause }),
    ),
  );

  const responder = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const { chave, ...envio } = yield* decodePergunta(yield* request.json);
    const threadId = deQuem(chave);
    if (threadId === null) return HttpServerResponse.empty({ status: 403 });
    const regra = regraDoGithub();
    const motivo =
      regra === undefined ? SEM_RESPOSTA : yield* regra.avaliarEnvio({ ...envio, threadId });
    return yield* HttpServerResponse.json(
      motivo === null ? { passa: true } : { passa: false, motivo },
    );
  }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 400 })));

  return { ligar, responder };
};

export const layer = Layer.unwrap(
  Effect.sync(() => {
    const { ligar, responder } = make();
    return Layer.mergeAll(HttpRouter.add("POST", CAMINHO, responder), Layer.effectDiscard(ligar));
  }),
);
