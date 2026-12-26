import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AssistantId, EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { definirFonteDeLogins } from "../cofre/ligacoes.ts";
import * as cofre from "../cofre/mcp.ts";
import { limparSegredos, redigir } from "../cofre/navegador/redigir.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import * as JocaPermissoes from "../permissoes/JocaPermissoes.ts";
import * as JocaVirtual from "./JocaVirtual.ts";
import * as ScreenHandlers from "./screenHandlers.ts";
import * as VirtualScreens from "./screens.ts";
import { VirtualScreenToolkit } from "./screenTools.ts";

const threadId = ThreadId.make("thread-1");
const assistantId = AssistantId.make("assistant-1");
const environmentId = EnvironmentId.make("environment:test");
const owner: VirtualScreens.ScreenOwner = {
  assistantId,
  home: null,
  environmentId,
  threadId,
  title: "Ana",
};

type Who = "main" | "routine" | "bot";

const observe = Effect.gen(function* () {
  const toolkit = yield* VirtualScreenToolkit;
  return yield* toolkit.handle("joca_screen_observe", {}).pipe(
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result),
  );
});

const fill = Effect.gen(function* () {
  const toolkit = yield* cofre.toolkit;
  return yield* toolkit.handle("joca_vault_fill", { kind: "login" }).pipe(
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result),
  );
});

const act = (
  input:
    | { readonly action: "key"; readonly key: string }
    | { readonly action: "click"; readonly ref: number; readonly count: 2 },
) =>
  Effect.gen(function* () {
    const toolkit = yield* VirtualScreenToolkit;
    return yield* toolkit.handle("joca_screen_act", input).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result),
    );
  });

const allow: JocaPermissoes.Avaliacao = { _tag: "Permitir" };
const ask: JocaPermissoes.Avaliacao = { _tag: "Pedir", motivo: "Asked the user.", noticeId: "n" };

/** One tool call from a chat of the assistant: what reached its screen and what was asked. */
const call = <A, E, R>(
  who: Who,
  tool: Effect.Effect<A, E, R>,
  verdict: JocaPermissoes.Avaliacao = allow,
  aimedAt: Readonly<Record<string, unknown>> = {},
) =>
  Effect.gen(function* () {
    const reached: Array<string> = [];
    const asked: Array<unknown> = [];
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: "provider:test",
        thread: {
          threadId,
          providerSessionId: "provider:test",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        ...(who === "routine" ? { jocaRotina: true } : {}),
        ...(who === "bot" ? { jocaBot: true } : {}),
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        assistant: { id: assistantId, environmentId: null, role: who },
      }),
      Layer.succeed(ThreadManagement.ThreadManagementService, {
        getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
        streamDomainEvents: Stream.empty,
      } as never),
      Layer.succeed(JocaPermissoes.JocaPermissoes, {
        avaliar: (pedido: PedidoAoTravao, options?: { readonly preso?: unknown }) =>
          Effect.sync(() => {
            const { ferramenta, argumentos } = pedido;
            asked.push({ ferramenta, argumentos, preso: options?.preso });
            return verdict;
          }),
      } as never),
      Layer.succeed(JocaAssistentes.JocaAssistentes, {
        listar: Effect.succeed([{ id: assistantId, name: "Ana", state: "ready" }]),
      } as never),
      Layer.succeed(VirtualScreens.AssistantScreens, {
        run: (screen, command) =>
          Effect.sync(() => {
            reached.push(`${command.op}:${screen.assistantId}`);
            const page = { url: "https://shop.test/mail?id=1#top", title: "Shop" };
            return {
              result:
                command.op === "aim"
                  ? { ...page, label: "", field: false, seen: "item", ...aimedAt }
                  : { ...page, text: "hello" },
              handedBack: false,
              moved: false,
            };
          }),
        signIn: (screen, _username, refusal) =>
          Effect.gen(function* () {
            const refused = yield* refusal("https://shop.test");
            if (refused !== null) return { filled: false as const, reason: refused };
            reached.push(`signIn:${screen.assistantId}`);
            return { filled: true as const };
          }),
      }),
    );
    const result = yield* tool.pipe(
      Effect.provide(
        Layer.mergeAll(
          McpToolAccess.HandlersLayer.layer(ScreenHandlers.layer),
          McpToolAccess.HandlersLayer.layer(cofre.handlersLayer),
        ).pipe(Layer.provideMerge(dependencies)),
      ),
    );
    return { result, reached, asked };
  });

describe("an assistant's screen, at the tools", () => {
  it.effect("a routine and a bot of an assistant use that assistant's screen", () =>
    Effect.gen(function* () {
      for (const who of ["routine", "bot"] as const) {
        const { reached } = yield* call(who, observe);
        expect(reached).toEqual(["look:assistant-1"]);
      }
    }),
  );

  it.effect("the vault types a login only for a chat the person drives", () =>
    Effect.gen(function* () {
      // A routine is stopped even before the vault: it may only read.
      for (const [who, why] of [
        ["routine", "may only read"],
        ["bot", "only from the owner's own chats"],
      ] as const) {
        const { result, reached } = yield* call(who, fill);
        expect(result).toMatchObject({ message: expect.stringContaining(why) });
        expect(reached).toEqual([]);
      }
      const mine = yield* call("main", fill);
      expect(mine.result).toMatchObject({ status: "filled" });
      expect(mine.reached).toEqual(["signIn:assistant-1"]);
    }),
  );

  it.effect("the vault asks the person naming the site, and types nothing until then", () =>
    Effect.gen(function* () {
      const { result, reached, asked } = yield* call("main", fill, ask);
      expect(result).toMatchObject({ status: "refused", reason: "Asked the user." });
      expect(reached).toEqual([]);
      expect(asked).toEqual([
        { ferramenta: "joca_vault_signin", argumentos: { site: "https://shop.test" } },
      ]);
    }),
  );

  it.effect("Delete asks first, and the «sim» is held to the whole address", () =>
    Effect.gen(function* () {
      const { result, reached, asked } = yield* call(
        "main",
        // This tool fails where the vault's answers with a refusal.
        act({ action: "key", key: "Delete" }).pipe(Effect.flip),
        ask,
      );
      expect(result).toMatchObject({ message: "Asked the user." });
      expect(reached).toEqual(["aim:assistant-1"]);
      expect(asked).toEqual([
        {
          ferramenta: "joca_screen_press",
          argumentos: { action: "press_key", key: "Delete", label: "", field: false },
          preso: ["https://shop.test/mail?id=1#top", ""],
        },
      ]);
    }),
  );

  it.effect("a double click asks as one, saying how its form is sent", () =>
    Effect.gen(function* () {
      const form = {
        to: "https://shop.test/invoices/3",
        submits: true,
        method: "delete",
        ownAction: true,
      };
      const { asked } = yield* call(
        "main",
        act({ action: "click", ref: 1, count: 2 }).pipe(Effect.flip),
        ask,
        { ...form, frame: "https://pay.shop.test/list" },
      );
      expect(asked).toMatchObject([
        {
          argumentos: {
            action: "click",
            count: 2,
            ...form,
            frame: "https://pay.shop.test/list",
          },
        },
      ]);
    }),
  );
});

describe("signing in on an assistant's screen", () => {
  it.effect("types only into an https page, with the password already hidden from agents", () =>
    Effect.gen(function* () {
      const password = "Hunter2-only-a-test";
      let origin = "http://shop.test";
      const typed: Array<{ readonly origin: string; readonly asAgentsReadIt: string }> = [];
      const read: Array<string> = [];
      const allowed = () => Effect.succeed(null);
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          definirFonteDeLogins((pedido) => {
            read.push(pedido.origin);
            return Promise.resolve({
              ok: true,
              entrada: { origin: pedido.origin, username: "maria", password },
            });
          }),
        ),
        () =>
          Effect.sync(() => {
            definirFonteDeLogins(undefined);
            limparSegredos();
          }),
      );
      const computer = Layer.succeed(JocaVirtual.JocaVirtual, {
        drive: ((_screen, command) =>
          Effect.gen(function* () {
            const where = { url: `${origin}/login`, title: "Shop" };
            if (command.op === "signin") {
              const now = yield* Clock.currentTimeMillis;
              typed.push({
                origin: command.origin,
                asAgentsReadIt: redigir(command.password, now),
              });
              return { result: { ...where, done: "filled" }, handedBack: false };
            }
            return { result: { ...where, origin, document: "page-1" }, handedBack: false };
          })) satisfies JocaVirtual.JocaVirtual["Service"]["drive"],
      } as never);
      yield* Effect.gen(function* () {
        const screens = yield* VirtualScreens.AssistantScreens;
        // Nothing was opened yet, so there is nowhere to type.
        expect((yield* screens.signIn(owner, undefined, allowed)).filled).toBe(false);
        yield* screens.run(owner, { op: "look" });
        expect((yield* screens.signIn(owner, undefined, allowed)).filled).toBe(false);
        expect(typed).toEqual([]);
        origin = "https://shop.test";
        const refused = yield* screens.signIn(owner, undefined, (site) =>
          Effect.succeed(`not on ${site}`),
        );
        expect(refused).toMatchObject({ filled: false, reason: "not on https://shop.test" });
        expect([...read, ...typed]).toEqual([]);
        expect((yield* screens.signIn(owner, undefined, allowed)).filled).toBe(true);
        expect(typed).toEqual([{ origin, asAgentsReadIt: "[cofre]" }]);
      }).pipe(
        Effect.provide(
          VirtualScreens.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                computer,
                ServerConfig.layerTest(process.cwd(), { prefix: "joca-screens-" }),
              ),
            ),
            Layer.provide(NodeServices.layer),
          ),
        ),
      );
    }).pipe(Effect.scoped),
  );
});
