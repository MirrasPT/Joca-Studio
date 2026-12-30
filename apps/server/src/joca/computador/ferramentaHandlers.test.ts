import { describe, expect, it } from "@effect/vitest";
import {
  AssistantId,
  EnvironmentId,
  type JocaControlMonitor,
  OrchestratorMcpFailure,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { McpSchema } from "effect/ai";

import * as McpClientInput from "../../mcp/McpClientInput.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as JocaControlo from "../controlo/JocaControlo.ts";
import * as CuaDriver from "./CuaDriver.ts";
import { PERMISSIONS_PENDING } from "./CuaDriver.ts";
import { ComputerStandardToolkit } from "./ferramenta.ts";
import * as ComputerHandlers from "./ferramentaHandlers.ts";
import { aoAlcance, noLugar, porOrdem } from "./molduras.ts";
import { appLabel, formatWindows, isJocaStudio, janelaDe, treeText } from "./ferramentaHandlers.ts";
import { refusal, refusedInMode, SEM_GESTORES, stepTargets } from "./passos.ts";
import { criarPosicoes } from "./posicoes.ts";
import { eSoUmNome, mesmoAlvo, pedeSempre } from "./programas.ts";

const threadId = ThreadId.make("thread-1");
const stopped = new OrchestratorMcpFailure({ code: "capability_denied", message: "Stop" });
const janela = (app_name: string) => [{ pid: 7, window_id: 9, app_name, title: "janela" }];

/** A tool against a driver and a control that only record what reached the computer. */
const usar = (
  tool:
    | "computer_observe"
    | "computer_act"
    | "computer_batch"
    | "computer_annotate"
    | "computer_window",
  input: unknown,
  options: {
    readonly allowed?: ReadonlyArray<string>;
    /** What each read of the open windows answers; the last one repeats. */
    readonly windows?: ReadonlyArray<ReadonlyArray<ComputerHandlers.DriverWindow>>;
    readonly stopped?: boolean;
    /** The person said something the agent has not read. */
    readonly saidMore?: boolean;
    /** The chats whose acting call ended. */
    readonly answered?: Array<string>;
    readonly appPids?: ReadonlyArray<number>;
    /** The mode of the chat; without it, the chat asks for approval. */
    readonly fullAccess?: boolean;
    /** `unknown`: who the chat answers to could not be read. */
    readonly assistant?: "normal" | "routine" | "bot" | "unknown";
    /** A bot nobody promoted, whether or not it answers to an assistant. */
    readonly jocaBot?: boolean;
    readonly subagent?: boolean;
    /** Where what would go on the screen is collected. */
    readonly drawn?: Array<unknown>;
    /** The windows the desktop is told the chat is on. */
    readonly targets?: Array<unknown>;
    /** What happens in the chats while the tool runs, and when the watcher has seen it all. */
    readonly events?: Stream.Stream<unknown>;
    readonly seen?: Deferred.Deferred<void>;
    /** The mode the person left the chat in. */
    readonly mode?: "separate" | "together";
    /** The monitors the desktop says windows may go on. */
    readonly monitors?: ReadonlyArray<JocaControlMonitor>;
    /** All but the main monitor are unplugged once this call reached the computer. */
    readonly unplugOn?: string;
    /** The driver session each call was made in. */
    readonly sessions?: Array<string>;
    /** Where the errors the tool answered with are collected. */
    readonly errors?: Array<string>;
    /** Where the frames asked of the driver are collected. */
    readonly frames?: Array<unknown>;
    /** The window ignores the first frame asked of it, as one crossing scales does. */
    readonly stubborn?: boolean;
    /** A client that can ask the person: where the question lands and the reply it brings. */
    readonly ask?: {
      readonly request: Ref.Ref<McpSchema.InputRequired | undefined>;
      readonly reply?: McpSchema.InputRequired | undefined;
    };
  } = {},
) =>
  Effect.gen(function* () {
    const calls: string[] = [];
    const windows = [...(options.windows ?? [[]])];
    const moved = new Map<unknown, ComputerHandlers.DriverWindow["bounds"]>();
    let framesAsked = 0;
    const dependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:test"),
        requestNamespace: "provider:test",
        thread: {
          threadId,
          providerSessionId: "provider:test",
          providerInstanceId: ProviderInstanceId.make("codex"),
          ...(options.subagent === true ? { subagent: true } : {}),
        },
        ...(options.jocaBot === true ? { jocaBot: true } : {}),
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        ...(options.assistant === undefined
          ? {}
          : {
              assistant: {
                id: options.assistant === "unknown" ? null : AssistantId.make("assistant-1"),
                environmentId: null,
                role:
                  options.assistant === "normal" || options.assistant === "unknown"
                    ? "main"
                    : options.assistant,
              },
            }),
      }),
      Layer.succeed(ThreadManagement.ThreadManagementService, {
        getThreadShell: () =>
          Effect.succeed(
            liveThreadShell(threadId, {
              runtimeMode: options.fullAccess === true ? "full-access" : "approval-required",
            }),
          ),
        streamDomainEvents: options.events ?? Stream.empty,
      } as never),
      options.ask === undefined
        ? Layer.empty
        : Layer.mergeAll(
            Layer.succeed(McpClientInput.McpClientInput, { request: options.ask.request }),
            Layer.succeed(McpSchema.McpRequestContext, {
              clientCapabilities: { elicitation: {} },
              requestState: options.ask.reply?.requestState,
              inputResponses: Object.fromEntries(
                Object.keys(options.ask.reply?.inputRequests ?? {}).map((key) => [
                  key,
                  { action: "accept" },
                ]),
              ),
            } as never),
          ),
      ServerSettings.layerTest({
        jocaComputerUseEnabled: true,
        jocaComputerUseApps: [...(options.allowed ?? [])],
      }),
      Layer.succeed(CuaDriver.CuaDriver, {
        isInstalled: Effect.succeed(true),
        install: Effect.void,
        call: (name, args, guard, session) =>
          Effect.suspend(() => guard ?? Effect.void).pipe(
            Effect.andThen(
              Effect.sync(() => {
                calls.push(name);
                options.sessions?.push(session);
                if (name === "set_window_frame") {
                  const { window_id, x, y, width, height } = args as Record<string, number>;
                  options.frames?.push({ window_id, x, y, width, height });
                  if (++framesAsked > 1 || options.stubborn !== true) {
                    moved.set(window_id, { x: x!, y: y!, width: width!, height: height! });
                  }
                }
                const listed = windows.length > 1 ? windows.shift() : windows[0];
                return {
                  windows: listed?.map((w) => ({
                    ...w,
                    bounds: moved.get(w.window_id) ?? w.bounds,
                  })),
                };
              }),
            ),
          ),
      }),
      Layer.succeed(JocaControlo.JocaControlo, {
        start: Effect.succeed(0),
        gate: () => (options.stopped ? Effect.fail(stopped) : Effect.succeed(false)),
        personSaid: () => Effect.void,
        unread: () =>
          options.saidMore === true
            ? Effect.fail(
                new OrchestratorMcpFailure({ code: "capability_denied", message: "read" }),
              )
            : Effect.void,
        answered: (thread) => Effect.sync(() => void options.answered?.push(thread)),
        open: () => Effect.succeed(options.mode ?? "separate"),
        update: (_threadId, { target }) =>
          Effect.sync(() => {
            options.targets?.push(target);
            return options.mode ?? "separate";
          }),
        monitors: Effect.sync(() => {
          const all = options.monitors ?? [];
          return options.unplugOn !== undefined && calls.includes(options.unplugOn)
            ? all.filter(({ primary }) => primary)
            : all;
        }),
        arrange: (_threadId, windowId) => Effect.sync(() => void calls.push(`arrange:${windowId}`)),
        arranged: () => Effect.void,
        close: () => Effect.void,
        askExpired: () => Effect.succeed(false),
        appPids: Effect.succeed(new Set(options.appPids)),
        takeMouse: () => Effect.sync(() => void calls.push("take")),
        mouseGate: () => Effect.void,
        withMouse: (_threadId, action) => action,
        releaseMouse: () => Effect.sync(() => void calls.push("release")),
        posicoes: criarPosicoes(),
        draw: (_threadId, draw) => Effect.sync(() => void options.drawn?.push(draw)),
        clearDrawings: (thread, sentAt) =>
          Effect.suspend(() => {
            options.drawn?.push(sentAt === undefined ? { marks: [] } : { cleared: thread, sentAt });
            return options.seen === undefined
              ? Effect.void
              : Deferred.succeed(options.seen, undefined);
          }),
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* ComputerStandardToolkit;
      yield* toolkit.handle(tool as never, input as never).pipe(
        Stream.unwrap,
        Stream.runDrain,
        Effect.catch((error) => Effect.sync(() => void options.errors?.push(error.message))),
      );
      if (options.seen !== undefined) yield* Deferred.await(options.seen);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ComputerHandlers.layerStandard).pipe(
          Layer.provideMerge(dependencies),
        ),
      ),
    );
    return calls;
  });

const click = { action: "click", args: { pid: 7, x: 1, y: 1 } };
const launch = (name: string) => ({ action: "launch_app", args: { name } });

describe("computer use, at the tools", () => {
  it.effect("after a Stop not even a read reaches the computer", () =>
    Effect.gen(function* () {
      expect(yield* usar("computer_observe", {}, { stopped: true })).toEqual([]);
    }),
  );

  it.effect("does nothing already decided once the person said something else", () =>
    Effect.gen(function* () {
      const allowed = ["notepad"];
      const windows = [janela("Notepad.exe")];
      const answered: string[] = [];
      const options = { allowed, windows, saidMore: true, answered };
      expect(yield* usar("computer_act", click, options)).not.toContain("click");
      // The result goes back with the message, so the next call is not refused again.
      expect(answered).toEqual([threadId]);
      expect(yield* usar("computer_act", click, { allowed, windows })).toContain("click");
      const borrow = { action: "click", args: { ...click.args, delivery_mode: "foreground" } };
      expect(
        yield* usar("computer_act", borrow, { ...options, assistant: "normal" }),
      ).not.toContain("take");
    }),
  );

  it.effect("a saved program counts however its name is written", () =>
    Effect.gen(function* () {
      const allowed = ["Notepad"];
      expect(yield* usar("computer_act", launch("NOTEPAD.EXE"), { allowed })).toEqual([
        "launch_app",
      ]);
    }),
  );

  it.effect("never drives a terminal, and below full access asks for system settings", () =>
    Effect.gen(function* () {
      const allowed = ["cmd", "regedit", "Windows PowerShell", "1Password"];
      for (const name of allowed) {
        expect(yield* usar("computer_act", launch(name), { allowed })).toEqual([]);
      }
      for (const name of ["cmd", "Windows PowerShell"]) {
        expect(yield* usar("computer_act", launch(name), { fullAccess: true })).toEqual([]);
      }
      expect(yield* usar("computer_act", launch("regedit"), { fullAccess: true })).toEqual([
        "launch_app",
      ]);
    }),
  );

  it.effect("never opens, drives or reads a password manager, whatever the mode", () =>
    Effect.gen(function* () {
      const typing = { action: "type_text", args: { pid: 7, text: "a" } };
      const front = { windows: [{ pid: 7, front: true }] };
      for (const name of ["1Password", "Bitwarden", "KeePassXC"]) {
        const windows = [janela(`${name}.exe`)];
        for (const mode of [
          { fullAccess: true },
          { fullAccess: true, assistant: "routine" as const },
          { allowed: [name, "notepad"] },
        ]) {
          const errors: Array<string> = [];
          const options = { ...mode, windows, errors };
          const reached = [
            yield* usar("computer_act", launch(name), options),
            yield* usar("computer_batch", { steps: [launch("notepad"), launch(name)] }, options),
            yield* usar("computer_act", click, options),
            yield* usar("computer_act", typing, options),
            yield* usar("computer_observe", { pid: 7 }, options),
            yield* usar("computer_window", front, options),
          ];
          expect(new Set(reached.flat()), name).toEqual(new Set(["list_windows"]));
          expect(errors, name).toEqual(Array.from({ length: 6 }, () => SEM_GESTORES));
        }
      }
      // The system's own, however its name is written.
      for (const name of ["Passwords.app", "Credential Manager", "Gestor de credenciais"]) {
        expect(yield* usar("computer_act", launch(name), { fullAccess: true }), name).toEqual([]);
      }
    }),
  );

  it.effect("knows Joca Studio by its processes, whatever the window is called", () =>
    Effect.gen(function* () {
      const calls = yield* usar("computer_act", click, {
        allowed: ["electron"],
        windows: [janela("electron.exe")],
        appPids: [7],
      });
      expect(calls).toEqual(["list_windows"]);
    }),
  );

  it.effect("points and draws where things are on the screen, and only on what it may", () =>
    Effect.gen(function* () {
      const bounds = { x: 100, y: 50, width: 406, height: 293 };
      const windows = [[{ ...janela("Notepad.exe")[0]!, bounds }]];
      const read = { allowed: ["notepad"], windows };
      const corners = [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ];
      const box = { kind: "box", points: corners };
      const drawn: Array<unknown> = [];
      yield* usar("computer_act", click, { ...read, drawn });
      yield* usar("computer_annotate", { pid: 7, marks: [box] }, { ...read, drawn });
      expect(drawn).toEqual([
        { cursor: { x: 101, y: 51 } },
        {
          asked: false,
          bounds,
          windowId: 9,
          marks: [
            {
              kind: "box",
              points: [
                { x: 100, y: 50 },
                { x: 105, y: 55 },
              ],
            },
          ],
        },
      ]);
      // Nothing to place it with, an element never read, and Joca Studio itself.
      drawn.length = 0;
      for (const marks of [[{ kind: "arrow" }], [{ kind: "box", element_token: "s9:1" }]]) {
        yield* usar("computer_annotate", { pid: 7, marks }, { ...read, drawn });
      }
      yield* usar("computer_annotate", { pid: 7, marks: [box] }, { ...read, drawn, appPids: [7] });
      expect(drawn).toEqual([]);
    }),
  );

  it.effect("never draws where nobody is watching, whatever the call says they asked", () =>
    Effect.gen(function* () {
      const bounds = { x: 0, y: 0, width: 400, height: 300 };
      const read = { allowed: ["notepad"], windows: [[{ ...janela("Notepad.exe")[0]!, bounds }]] };
      const note = { kind: "note", points: [{ x: 10, y: 10 }], label: "Teste" };
      const drawn: Array<unknown> = [];
      for (const who of [
        { assistant: "routine" },
        { assistant: "bot" },
        { assistant: "unknown" },
        { jocaBot: true },
        { subagent: true },
      ] as const) {
        yield* usar(
          "computer_annotate",
          { pid: 7, marks: [note], userAsked: true },
          { ...read, ...who, drawn },
        );
      }
      expect(drawn).toEqual([]);
    }),
  );

  it.effect("draws only inside the window it was allowed, and watches that window", () =>
    Effect.gen(function* () {
      const bounds = { x: 100, y: 50, width: 400, height: 300 };
      const read = { allowed: ["notepad"], windows: [[{ ...janela("Notepad.exe")[0]!, bounds }]] };
      const note = (x: number, y: number) => ({
        pid: 7,
        marks: [{ kind: "note", points: [{ x, y }], label: "a" }],
      });
      const drawn: Array<unknown> = [];
      const targets: Array<unknown> = [];
      for (const [x, y] of [
        [401, 10],
        [10, -1],
        [-300, 10],
      ] as const) {
        yield* usar("computer_annotate", note(x, y), { ...read, drawn, targets });
      }
      expect(drawn).toEqual([]);
      yield* usar("computer_annotate", note(400, 300), { ...read, drawn, targets });
      expect(drawn).toHaveLength(1);
      expect(targets.at(-1)).toEqual({ app: "Notepad", windowId: 9 });
    }),
  );

  it.effect("clears the drawings even when the window is minimised or gone", () =>
    Effect.gen(function* () {
      const drawn: Array<unknown> = [];
      const minimised = [[{ ...janela("Notepad.exe")[0]!, is_on_screen: false }]];
      for (const windows of [minimised, [[]]]) {
        yield* usar("computer_annotate", { pid: 7, marks: [] }, { windows, drawn });
      }
      expect(drawn).toEqual([{ marks: [] }, { marks: [] }]);
    }),
  );

  it.effect("a message from the person takes down what that chat had drawn", () =>
    Effect.gen(function* () {
      const message = (role: string, createdBy: string, at: number) => ({
        type: "message.updated",
        payload: { threadId, role, createdBy, createdAt: DateTime.makeUnsafe(at) },
      });
      const drawn: Array<unknown> = [];
      yield* usar(
        "computer_observe",
        {},
        {
          drawn,
          seen: yield* Deferred.make<void>(),
          // The agent's own reply and a message another agent sent are not the person.
          events: Stream.make(
            message("assistant", "agent", 1),
            message("user", "agent", 2),
            message("user", "user", 3),
          ),
        },
      );
      expect(drawn).toEqual([{ cleared: threadId, sentAt: 3 }]);
    }),
  );

  it.effect("borrows the real mouse only with a yes, and always gives it back", () =>
    Effect.gen(function* () {
      const borrow = { action: "click", args: { ...click.args, delivery_mode: "foreground" } };
      const read = { allowed: ["notepad"], windows: [janela("Notepad.exe")] };
      // Nobody can be asked: the server never runs it.
      expect(yield* usar("computer_act", borrow, read)).toEqual(["list_windows"]);
      // In full access nothing is asked, of an assistant's chat or of any other.
      for (const who of [{}, { assistant: "normal" as const }]) {
        const windows = [janela("Notepad.exe")];
        const calls = yield* usar("computer_act", borrow, { windows, fullAccess: true, ...who });
        expect(calls).toEqual(["list_windows", "take", "list_windows", "click", "release"]);
      }
    }),
  );

  it.effect("a menu that would come to the front needs the borrowed mouse on Windows", () =>
    Effect.gen(function* () {
      const args = { pid: 7, window_id: 9, path: ["File", "Open"] };
      const menu = { action: "invoke_menu", args };
      const borrow = { action: "invoke_menu", args: { ...args, delivery_mode: "foreground" } };
      const windows = [janela("Notepad.exe")];
      const on = (platform: NodeJS.Platform, input: unknown, options: Parameters<typeof usar>[2]) =>
        usar("computer_act", input, { allowed: ["notepad"], windows, ...options }).pipe(
          Effect.provideService(HostProcess.Platform, platform),
        );
      const errors: Array<string> = [];
      expect(yield* on("win32", menu, { errors })).not.toContain("invoke_menu");
      expect(errors[0]).toMatch(/element_token.*press_key.*delivery_mode "foreground"/);
      expect(yield* on("win32", menu, { mode: "together" })).toContain("invoke_menu");
      expect(yield* on("darwin", menu, {})).toContain("invoke_menu");

      // Lent as for any other action: with a yes, and only where somebody is watching.
      expect(yield* on("win32", borrow, { fullAccess: true })).toEqual([
        "list_windows",
        "take",
        "list_windows",
        "invoke_menu",
        "release",
      ]);
      expect(yield* on("win32", borrow, {})).toEqual(["list_windows"]);
      expect(yield* on("win32", borrow, { fullAccess: true, assistant: "routine" })).not.toContain(
        "take",
      );
      expect(yield* on("darwin", borrow, { fullAccess: true })).toEqual([]);
    }),
  );

  it.effect("never lends the mouse where nobody is watching", () =>
    Effect.gen(function* () {
      const borrow = { action: "click", args: { ...click.args, delivery_mode: "foreground" } };
      const read = { allowed: ["notepad"], windows: [janela("Notepad.exe")] };
      for (const who of [
        { assistant: "routine" as const },
        { assistant: "bot" as const },
        { assistant: "normal" as const, jocaBot: true },
        { assistant: "normal" as const, subagent: true },
        { assistant: "unknown" as const },
      ]) {
        const calls = yield* usar("computer_act", borrow, { ...read, ...who, fullAccess: true });
        expect(calls).not.toContain("take");
        expect(calls).not.toContain("click");
      }
    }),
  );

  it.effect("asks once for the mouse on a program it asks for every time", () =>
    Effect.gen(function* () {
      const borrow = { action: "click", args: { ...click.args, delivery_mode: "foreground" } };
      const request = yield* Ref.make<McpSchema.InputRequired | undefined>(undefined);
      let reply: McpSchema.InputRequired | undefined;
      let calls: string[] = [];
      // The client calls again with each answer, until nothing is left to ask.
      for (let round = 0; round < 4 && !calls.includes("click"); round++) {
        yield* Ref.set(request, undefined);
        calls = yield* usar("computer_act", borrow, {
          windows: [janela("regedit.exe")],
          ask: { request, reply },
        });
        reply = yield* Ref.get(request);
      }
      expect(calls).toContain("click");
    }),
  );

  it.effect("asks once for a batch of programs that are asked for every time", () =>
    Effect.gen(function* () {
      const windows = [
        [...janela("regedit.exe"), { pid: 8, window_id: 10, app_name: "taskmgr.exe", title: "b" }],
      ];
      const other = { action: "click", args: { pid: 8, x: 1, y: 1 } };
      for (const steps of [
        [click, other],
        [click, { ...other, args: { ...other.args, delivery_mode: "foreground" } }],
      ]) {
        const request = yield* Ref.make<McpSchema.InputRequired | undefined>(undefined);
        let reply: McpSchema.InputRequired | undefined;
        let calls: string[] = [];
        for (let round = 0; round < 4 && !calls.includes("click"); round++) {
          yield* Ref.set(request, undefined);
          calls = yield* usar("computer_batch", { steps }, { windows, ask: { request, reply } });
          reply = yield* Ref.get(request);
        }
        expect(calls).toContain("click");
      }
    }),
  );

  it.effect("refuses a tab showing Joca Studio, in any browser", () =>
    Effect.gen(function* () {
      const tab = [{ pid: 7, window_id: 9, app_name: "chrome.exe", title: "JOCA STUDIO" }];
      expect(yield* usar("computer_act", click, { allowed: ["chrome"], windows: [tab] })).toEqual([
        "list_windows",
      ]);
      // Turned into it between the check and the click.
      const turned = [{ pid: 7, window_id: 9, app_name: "chrome.exe", title: "janela" }];
      expect(
        yield* usar("computer_act", click, { allowed: ["chrome"], windows: [turned, tab] }),
      ).toEqual(["list_windows", "list_windows"]);
      expect(isJocaStudio({ app_name: "explorer.exe", title: "Joca_Studio" })).toBe(false);
    }),
  );

  it.effect("does not act on a window that changed since it was checked", () =>
    Effect.gen(function* () {
      const allowed = ["notepad"];
      const same = yield* usar("computer_act", click, {
        allowed,
        windows: [janela("Notepad.exe")],
      });
      expect(same).toEqual(["list_windows", "list_windows", "click"]);
      const changed = yield* usar("computer_act", click, {
        allowed,
        windows: [janela("Notepad.exe"), janela("Calculator.exe")],
      });
      expect(changed).toEqual(["list_windows", "list_windows"]);
    }),
  );

  it.effect(
    "reads and acts in the same driver session, or the click never finds what was read",
    () =>
      Effect.gen(function* () {
        const sessions: Array<string> = [];
        const options = { allowed: ["notepad"], windows: [janela("Notepad.exe")], sessions };
        yield* usar("computer_observe", { pid: 7 }, options);
        expect(yield* usar("computer_act", click, options)).toContain("click");
        expect(new Set(sessions)).toEqual(new Set([`joca-${threadId}`]));
      }),
  );

  it.effect("a step that names its window is not refused for another window of that process", () =>
    Effect.gen(function* () {
      const host = { pid: 8, app_name: "ApplicationFrameHost.exe" };
      const calculator = { ...host, window_id: 20, title: "Calculadora" };
      const settings = { ...host, window_id: 21, title: "Definições" };
      const step = { action: "press_key", args: { pid: 8, window_id: 20, key: "1" } };
      const allowed = ["calculadora"];
      expect(
        yield* usar("computer_act", step, { allowed, windows: [[calculator, settings]] }),
      ).toContain("press_key");
      // The window itself changed: closed, or its number is another program's now.
      for (const now of [[settings], [{ ...calculator, title: "Fotografias" }, settings]]) {
        expect(
          yield* usar("computer_act", step, { allowed, windows: [[calculator, settings], now] }),
        ).not.toContain("press_key");
      }
    }),
  );
});

describe("arranging windows", () => {
  const monitor = { x: 0, y: 0, width: 1920, height: 1048, scale: 1, primary: true };
  const second = { x: -1920, y: 0, width: 1920, height: 1048, scale: 1.5, primary: false };
  const bounds = { x: 100, y: 50, width: 406, height: 293 };
  const notepad = { pid: 7, window_id: 9, app_name: "Notepad.exe", title: "a", bounds };
  const paint = { pid: 8, window_id: 11, app_name: "mspaint.exe", title: "b", bounds };
  const two = {
    mode: "together" as const,
    monitors: [second, monitor],
    allowed: ["notepad", "mspaint"],
    windows: [[notepad, paint]],
  };
  const acted = (calls: ReadonlyArray<string>) => calls.filter((call) => call !== "list_windows");
  const left = { windows: [{ pid: 7, slot: "left" }] };

  it.effect("remembers each window before moving it into its half", () =>
    Effect.gen(function* () {
      const frames: Array<unknown> = [];
      const input = {
        windows: [
          { pid: 7, slot: "left" },
          { pid: 8, slot: "right", front: true },
        ],
        // The main monitor is 1, whatever order the desktop listed them in.
        monitor: 1,
      };
      const calls = yield* usar("computer_window", input, { ...two, frames });
      expect(acted(calls)).toEqual([
        "arrange:9",
        "set_window_frame",
        "arrange:11",
        "set_window_frame",
        "bring_to_front",
      ]);
      expect(frames).toEqual([
        { window_id: 9, x: 0, y: 0, width: 960, height: 1048 },
        { window_id: 11, x: 960, y: 0, width: 960, height: 1048 },
      ]);
    }),
  );

  it.effect("moves no window once the person said something else", () =>
    Effect.gen(function* () {
      const calls = yield* usar("computer_window", left, { ...two, saidMore: true });
      expect(calls).not.toContain("set_window_frame");
    }),
  );

  it.effect("asks again for a frame the window did not take, and watches that window", () =>
    Effect.gen(function* () {
      const frames: Array<unknown> = [];
      const targets: Array<unknown> = [];
      yield* usar("computer_window", left, { ...two, frames, targets, stubborn: true });
      expect(frames).toHaveLength(2);
      expect(targets).toEqual([{ app: "Notepad", windowId: 9 }]);
    }),
  );

  it.effect("counts with the monitors of now, also when one leaves halfway", () =>
    Effect.gen(function* () {
      const onSecond = { x: -1500, y: 100 };
      const input = {
        windows: [
          { pid: 7, ...onSecond },
          { pid: 8, ...onSecond },
        ],
      };
      const frames: Array<unknown> = [];
      yield* usar("computer_window", input, { ...two, frames, unplugOn: "arrange:11" });
      expect(frames).toEqual([
        { window_id: 9, ...onSecond, width: 406, height: 293 },
        { window_id: 11, x: -206, y: 100, width: 406, height: 293 },
      ]);

      // Between the two times a window is asked: the second one already counts without it.
      const again: Array<unknown> = [];
      yield* usar(
        "computer_window",
        { windows: [{ pid: 7, ...onSecond }] },
        { ...two, frames: again, stubborn: true, unplugOn: "set_window_frame" },
      );
      expect(again.at(-1)).toEqual({ window_id: 9, x: -206, y: 100, width: 406, height: 293 });
    }),
  );

  it.effect("says a monitor that left is not there, instead of using it", () =>
    Effect.gen(function* () {
      const errors: Array<string> = [];
      const input = { windows: [{ pid: 7, slot: "left" }], monitor: 2 };
      const calls = yield* usar("computer_window", input, {
        ...two,
        errors,
        unplugOn: "arrange:9",
      });
      expect(calls).not.toContain("set_window_frame");
      expect(errors).toEqual(["No monitor 2. Monitors: 1 = 0,0 1920x1048."]);
    }),
  );

  it.effect("keeps the size it was not told, and the title bar within reach", () =>
    Effect.gen(function* () {
      const frames: Array<unknown> = [];
      yield* usar(
        "computer_window",
        { windows: [{ pid: 7, x: 5000, y: -900 }] },
        { ...two, frames },
      );
      expect(frames).toEqual([{ window_id: 9, x: 1820, y: 0, width: 406, height: 293 }]);
    }),
  );

  it.effect(
    "moves nothing apart, stopped, on a program not allowed or where none can go back",
    () =>
      Effect.gen(function* () {
        const nothing = [
          { ...two, mode: "separate" as const },
          { ...two, stopped: true },
          { ...two, allowed: ["mspaint"] },
          { ...two, monitors: [] },
        ];
        for (const options of nothing) {
          expect(acted(yield* usar("computer_window", left, options))).toEqual([]);
        }
      }),
  );

  it.effect("never moves Joca Studio, a terminal, or a window that became another", () =>
    Effect.gen(function* () {
      const as = (app_name: string) => [[{ ...notepad, app_name }]];
      for (const options of [
        { ...two, appPids: [7] },
        { ...two, allowed: ["cmd"], windows: as("cmd.exe") },
        { ...two, windows: [...as("Notepad.exe"), ...as("regedit.exe")] },
      ]) {
        expect(acted(yield* usar("computer_window", left, options))).toEqual([]);
      }
    }),
  );

  it("cuts halves and thirds without gaps, whatever the monitor", () => {
    const area = { x: -1280, y: 40, width: 1279, height: 711 };
    const [a, b, c] = (["left-third", "middle-third", "right-third"] as const).map((slot) =>
      noLugar(slot, area),
    );
    expect([a!.x + a!.width, b!.x + b!.width, c!.x + c!.width]).toEqual([b!.x, c!.x, -1]);
    expect(noLugar("bottom-right", area)).toEqual({ x: -640, y: 396, width: 639, height: 355 });
  });

  it("leaves enough title bar to grab on a monitor scaled larger", () => {
    const monitors = porOrdem([second, monitor]);
    expect(monitors[0]).toBe(monitor);
    // Off the left of the far monitor: 300 pixels stay, which is 200 at its 150 %.
    expect(aoAlcance({ x: -5000, y: 2000, width: 800, height: 600 }, monitors)).toEqual({
      x: -2420,
      y: 1000,
      width: 800,
      height: 600,
    });
    expect(aoAlcance({ x: 0, y: 0, width: 5000, height: 10 }, monitors)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 32,
    });
  });
});

describe("computer use", () => {
  it("names store apps by their window, not their shared host", () => {
    expect(appLabel({ app_name: "ApplicationFrameHost.exe", title: "Calculadora" })).toBe(
      "Calculadora",
    );
    expect(appLabel({ app_name: "Notepad.exe", title: "links.txt - Bloco de notas" })).toBe(
      "Notepad",
    );
  });

  it("never lists Joca Studio's own windows", () => {
    expect(isJocaStudio({ app_name: "Joca Studio.exe" })).toBe(true);
    const text = formatWindows([
      { pid: 1, window_id: 10, app_name: "Joca Studio.exe", title: "chat" },
      { pid: 2, window_id: 20, app_name: "explorer.exe", title: "Downloads" },
      { pid: 3, window_id: 30, app_name: "explorer.exe", title: "" },
    ]);
    expect(text).toBe('pid=2 windowId=20 app=explorer title="Downloads"');
  });

  describe("a macOS window out of the user's sight", () => {
    const slicer = { pid: 7, app_name: "AnycubicSlicerNext", is_on_screen: false };
    const noutroEspaco = {
      ...slicer,
      window_id: 70,
      title: "exemplo",
      on_current_space: false,
      space_ids: [4],
    };
    const escondida = { ...noutroEspaco, window_id: 71, on_current_space: true, space_ids: [1] };
    /** Closed by its app and kept in memory: in no Space. */
    const fechada = { ...noutroEspaco, window_id: 72, title: "Preferences", space_ids: [] };
    /** Windows and Linux say nothing about Spaces. */
    const minimizada = { ...slicer, window_id: 73, title: "Notas" };

    it("is listed with where it is and how to act on it", () => {
      expect(formatWindows([noutroEspaco, escondida, fechada, minimizada]).split("\n")).toEqual([
        'pid=7 windowId=70 app=AnycubicSlicerNext title="exemplo" (on another Space: use element_token, not x,y)',
        'pid=7 windowId=71 app=AnycubicSlicerNext title="exemplo" (hidden or minimised: use element_token, not x,y)',
      ]);
    });

    it("is found by its pid, after any window on screen", () => {
      const ajudante = { ...noutroEspaco, window_id: 74, title: "" };
      const aVista = { ...slicer, window_id: 75, title: "Alerta", is_on_screen: true };
      expect(janelaDe([ajudante, noutroEspaco], 7, undefined)?.window_id).toBe(70);
      expect(janelaDe([noutroEspaco, aVista], 7, undefined)?.window_id).toBe(75);
      expect(janelaDe([noutroEspaco, aVista], 7, 70)?.window_id).toBe(70);
      expect(janelaDe([fechada, minimizada], 7, undefined)).toBeUndefined();
      expect(janelaDe([noutroEspaco], 8, undefined)).toBeUndefined();
    });
  });

  const known = {
    snapshots: new Map([["s00000012", { app: "Calculadora", windowId: 4 }]]),
    windows: [
      { pid: 7, windowId: 9, app: "Notepad", onScreen: true },
      { pid: 8, windowId: 20, app: "Calculadora", onScreen: true },
      { pid: 8, windowId: 21, app: "Definições", onScreen: true },
    ],
  };

  it("finds every app a step touches, so each one is asked for", () => {
    expect(
      stepTargets({ action: "click", args: { element_token: "s00000012:33" } }, known),
    ).toEqual({ apps: ["Calculadora"], windowId: 4 });
    expect(stepTargets({ action: "scroll", args: { pid: 7 } }, known)?.apps).toEqual(["Notepad"]);
    expect(stepTargets({ action: "launch_app", args: { name: "calc" } }, known)?.apps).toEqual([
      "calc",
    ]);
    // One process with windows of two apps: a pid alone needs both allowed.
    expect(stepTargets({ action: "scroll", args: { pid: 8 } }, known)?.apps).toEqual([
      "Calculadora",
      "Definições",
    ]);
    expect(
      stepTargets({ action: "click", args: { element_token: "s000000ff:1" } }, known),
    ).toBeUndefined();
    expect(stepTargets({ action: "click", args: { x: 1, y: 1 } }, known)).toBeUndefined();
    // An element read in one window, with another one named.
    expect(
      stepTargets({ action: "click", args: { element_token: "s00000012:1", window_id: 9 } }, known),
    ).toBeUndefined();
  });

  it("refuses every way of taking the owner's mouse, keyboard or screen", () => {
    for (const args of [
      { pid: 7, x: 1, y: 1, delivery_mode: "system" },
      { pid: 7, x: 1, y: 1, scope: "desktop" },
      { pid: 7, target: { kind: "desktop" } },
      { x: 1, y: 1 },
    ]) {
      expect(refusal({ action: "click", args })).toBeDefined();
    }
    // Only the actions that can borrow the mouse may ask for it.
    expect(
      refusal({ action: "set_value", args: { pid: 7, value: "a", delivery_mode: "foreground" } }),
    ).toBeDefined();
    expect(refusal({ action: "press_key", args: { key: "enter" } })).toBeDefined();
    expect(
      refusal({ action: "launch_app", args: { path: "C:\\Users\\dev\\x.exe" } }),
    ).toBeDefined();
    expect(refusal({ action: "click", args: { pid: 7, x: 1, y: 1 } })).toBeUndefined();
    expect(refusedInMode({ action: "bring_to_front", args: {} }, "separate")).toBeDefined();
    expect(refusedInMode({ action: "bring_to_front", args: {} }, "together")).toBeUndefined();
    expect(refusedInMode({ action: "click", args: {} }, "separate")).toBeUndefined();
  });

  it("keeps terminals, system shortcuts and the file explorer out, however written", () => {
    for (const name of ["cmd.", "wt. .", "regedit.exe.", "Explorer", "git-cmd", "putty"]) {
      const refused = refusal({ action: "launch_app", args: { name } }) !== undefined;
      expect(refused || pedeSempre(name), name).toBe(true);
    }
    expect(pedeSempre("explorer")).toBe(true);
    expect(pedeSempre("Configurações")).toBe(true);
    for (const args of [
      { pid: 7, keys: ["win", "r"] },
      { pid: 7, keys: ["ctrl+shift+esc"] },
      { pid: 7, key: "delete", modifiers: ["ctrl", "alt"] },
      { pid: 7, key: "Win" },
      { pid: 7, keys: ["r", "LWin"] },
      { pid: 7, key: "x", modifiers: ["cmd"] },
      { pid: 7, keys: ["right_win", "r"] },
      { pid: 7, keys: ["lctrl", "ralt", "delete"] },
    ]) {
      const action = "keys" in args ? "hotkey" : "press_key";
      // The system shortcut is the reason, not an argument that action does not take.
      expect(refusal({ action, args }, "win32") ?? "", JSON.stringify(args)).toContain(
        "System shortcuts",
      );
    }
    // On a Mac, Command is an everyday key.
    expect(
      refusal({ action: "hotkey", args: { pid: 7, keys: ["cmd", "s"] } }, "darwin"),
    ).toBeUndefined();
    expect(mesmoAlvo("computer:Notepad.EXE. ", "computer:notepad")).toBe(true);
    for (const name of [".", " . "]) expect(eSoUmNome(name), name).toBe(false);
    expect(refusal({ action: "hotkey", args: { pid: 7, keys: ["ctrl", "s"] } })).toBeUndefined();
    expect(refusal({ action: "press_key", args: { pid: 7, key: "escape" } })).toBeUndefined();
  });

  it("turns what the agent saw into places on the screen", () => {
    const posicoes = criarPosicoes();
    // A 406x293 window whose picture, half size, leaves out the one pixel border.
    const window = { x: 1467, y: 40, width: 406, height: 293 };
    posicoes.capturou(9, {
      screenshot_width: 202,
      screenshot_height: 145,
      screenshot_original_width: 404,
      screenshot_original_height: 291,
    });
    expect(posicoes.daCaptura(9, window, { x: 101, y: 50 })).toEqual({ x: 1670, y: 141 });
    posicoes.leu(
      9,
      { elements: [{ element_index: 4, frame: { x: 1500, y: 100, w: 40, h: 20 } }] },
      false,
    );
    // A later read brings only what changed: the rest stays where it was.
    posicoes.leu(9, { tree_diff: "~", elements: [] }, false);
    expect(posicoes.doPasso(9, window, { element_token: "s1:4" })).toEqual({ x: 1520, y: 110 });
    expect(posicoes.daMarca(9, window, { kind: "circle", element_token: "s1:4" })).toEqual([
      { x: 1496, y: 96 },
      { x: 1544, y: 124 },
    ]);
  });

  it("shows only the changed rows on a later read", () => {
    expect(treeText({ tree_markdown: '- [8] Text "0"' })).toBe('- [8] Text "0"');
    expect(treeText({ since: "s1", tree_diff: '~ [8] Text "15"', tree_format: "markdown" })).toBe(
      '~ [8] Text "15"',
    );
  });

  it("recognises the macOS answer while permissions are missing", () => {
    expect(
      PERMISSIONS_PENDING.test(
        "permissions_pending: macOS Accessibility or Screen Recording permission is still pending; no action started, retry after the permission gate completes",
      ),
    ).toBe(true);
    expect(PERMISSIONS_PENDING.test('{"windows":[]}')).toBe(false);
  });
});
