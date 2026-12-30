// JOCA: COMPUTADOR — o que as ferramentas `computer_*` fazem. Fora do acesso total, cada programa
// pede autorização na primeira vez; o Joca Studio nunca se lê a si próprio; tudo para se o dono o
// desligar ou carregar em «Parar».
import { type JocaControlMark, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { eGestorDePasswords } from "@t3tools/shared/jocaPartilha";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as McpClientInput from "../../mcp/McpClientInput.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { loadCaller } from "../../mcp/threadAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { makeChatDoControlo } from "../controlo/chat.ts";
import * as JocaControlo from "../controlo/JocaControlo.ts";
import * as CuaDriver from "./CuaDriver.ts";
import { ComputerScreenshotToolkit, ComputerStandardToolkit } from "./ferramenta.ts";
import { aoAlcance, monitorDe, noLugar, porOrdem } from "./molduras.ts";
import {
  type Janelas,
  type Passo,
  pedeRato,
  refusal,
  refusedInMode,
  SEM_GESTORES,
  SEM_TERMINAIS,
  stepTargets,
  stillSame,
} from "./passos.ts";
import type { Retangulo } from "./posicoes.ts";
import { eTerminal, normalizarPrograma, pedeSempre } from "./programas.ts";

/** Elements a window read returns when no `query` narrows it: about 2 000 tokens (measured 2026-12-04). */
const DEFAULT_MAX_ELEMENTS = 80;

const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const asText = (value: unknown, max: number) =>
  encodeJson(value).pipe(
    Effect.map((text) => text.slice(0, max)),
    Effect.orElseSucceed(() => "(answer could not be shown)"),
  );

const fail = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });

export interface DriverWindow {
  readonly pid: number;
  readonly window_id: number;
  readonly app_name?: string | undefined;
  readonly title?: string | undefined;
  readonly is_on_screen?: boolean | undefined;
  /** macOS only: whether it is on the Space the user is looking at. */
  readonly on_current_space?: boolean | null | undefined;
  /** macOS only: empty for a window its app closed and kept in memory. */
  readonly space_ids?: ReadonlyArray<number> | null | undefined;
  /** Its place on the screen, border included. */
  readonly bounds?: Retangulo | undefined;
}

/** Store apps share one host process, so their window title names them instead. */
export const appLabel = (window: Pick<DriverWindow, "app_name" | "title">): string => {
  const app = (window.app_name ?? "").replace(/\.exe$/i, "").replace(/\.app$/i, "");
  if (/^ApplicationFrameHost$/i.test(app) && window.title) return window.title;
  return app || window.title || "unknown";
};

const NENHUM: ReadonlySet<number> = new Set();

/**
 * Joca Studio itself, by name, by the title its page has in a browser, or by being one of the
 * desktop app's processes: its windows hold the user's chats and must never reach a model this way.
 */
export const isJocaStudio = (
  window: Pick<DriverWindow, "app_name" | "title"> & { readonly pid?: number },
  appPids: ReadonlySet<number> = NENHUM,
): boolean =>
  /joca[\s_-]?studio/i.test(window.app_name ?? "") ||
  // In capitals, as the page writes it: a folder or a document about it does not count.
  (window.title ?? "").includes("JOCA STUDIO") ||
  (window.pid !== undefined && appPids.has(window.pid));

/**
 * On another Space, hidden or minimised on macOS: out of the user's sight, yet the driver reads it
 * and presses its elements. Windows and Linux report no Spaces, so there it is never the case.
 */
const foraDaVista = (w: DriverWindow): boolean =>
  w.is_on_screen === false &&
  typeof w.on_current_space === "boolean" &&
  (w.space_ids?.length ?? 0) > 0;

const alcancavel = (w: DriverWindow): boolean => w.is_on_screen !== false || foraDaVista(w);

const ondeEsta = (w: DriverWindow): string =>
  !foraDaVista(w)
    ? ""
    : w.on_current_space === false
      ? " (on another Space: use element_token, not x,y)"
      : " (hidden or minimised: use element_token, not x,y)";

/** The window a pid means: one on screen before one out of sight, a titled one before a helper. */
export const janelaDe = (
  windows: ReadonlyArray<DriverWindow>,
  pid: number,
  windowId: number | undefined,
): DriverWindow | undefined => {
  const doPid = windows.filter(
    (w) => w.pid === pid && alcancavel(w) && (windowId === undefined || w.window_id === windowId),
  );
  return (
    doPid.find((w) => w.is_on_screen !== false) ??
    doPid.find((w) => (w.title ?? "") !== "") ??
    doPid[0]
  );
};

export const formatWindows = (
  windows: ReadonlyArray<DriverWindow>,
  appPids: ReadonlySet<number> = NENHUM,
): string => {
  const rows = windows
    .filter((w) => alcancavel(w) && (w.title ?? "") !== "" && !isJocaStudio(w, appPids))
    .map(
      (w) =>
        `pid=${w.pid} windowId=${w.window_id} app=${appLabel(w)} title=${JSON.stringify(w.title)}${ondeEsta(w)}`,
    );
  return rows.length === 0 ? "No open windows." : rows.join("\n");
};

/** A first read sends the tree; a read with `since` sends only the changed rows, in `tree_diff`. */
export const treeText = (answer: Record<string, unknown>): string =>
  typeof answer.tree_diff === "string"
    ? answer.tree_diff
    : typeof answer.tree_markdown === "string"
      ? answer.tree_markdown
      : "";

/** Whether the window landed where asked, give or take a pixel of rounding. */
const sameFrame = (now: Retangulo | undefined, asked: Retangulo) =>
  now !== undefined &&
  (["x", "y", "width", "height"] as const).every((side) => Math.abs(now[side] - asked[side]) <= 2);

/** Only a chat the person is in may borrow the mouse or draw: not knowing who calls is nobody. */
const semPessoa = ({
  assistant,
  jocaRotina,
  jocaBot,
  thread,
}: McpInvocationContext.McpInvocationScope): boolean =>
  thread === undefined ||
  assistant?.id === null ||
  jocaRotina === true ||
  jocaBot === true ||
  thread.subagent === true ||
  assistant?.role === "routine" ||
  assistant?.role === "bot";

/**
 * The driver session of a chat. One each: a read by one chat replaces only its own earlier read of
 * that window, and the changes it is told about are the ones since its own.
 */
const driverSession = Effect.map(
  McpInvocationContext.McpInvocationContext,
  ({ thread }) => `joca-${thread?.threadId ?? "outside"}`,
);

const WAITING = { text: "Waiting for the user's answer in Joca Studio. Call again after it." };
/** What the whole-screen picture counts as when asking for permission. */
const WHOLE_SCREEN = "Ecrã inteiro";

/**
 * Lets the call touch these programs. Below Full access it asks once for each, through the list
 * kept on this machine. `false` means the question went out.
 */
const makeRequireApps = Effect.gen(function* () {
  const settings = yield* ServerSettingsService;

  const requireOn = settings.getSettings.pipe(
    Effect.mapError(() => fail("orchestration_error", "Could not read the settings.")),
    Effect.filterOrFail(
      (current) => current.jocaComputerUseEnabled,
      () =>
        fail(
          "capability_denied",
          "Computer use is turned off. The user can turn it on in Settings → Machines and phone → Computer use.",
        ),
    ),
  );

  /** In Full access the chat is asked nothing: that is what the person chose for it. */
  const fullAccess = Effect.map(loadCaller(), ({ limits }) => limits.runtimeMode === "full-access");

  /**
   * One question for the whole call: two answers that are never saved would forget each other and
   * ask forever. `false` means a question went out. Otherwise the programs asked every time that
   * are left for the mouse question to name, when the call also borrows the mouse.
   */
  const requireApps = Effect.fn("computer.requireApps")(function* (
    apps: ReadonlyArray<string>,
    borrowsMouse = false,
  ) {
    const unallowed: Array<string> = [];
    const asksNothing = yield* fullAccess;
    for (const app of new Set(apps)) {
      if (/joca[\s_-]?studio/i.test(app)) {
        return yield* fail("capability_denied", "Agents cannot drive Joca Studio itself.");
      }
      if (eTerminal(app)) return yield* fail("capability_denied", SEM_TERMINAIS);
      if (eGestorDePasswords(normalizarPrograma(app))) {
        return yield* fail("capability_denied", SEM_GESTORES);
      }
      const current = yield* requireOn;
      if (asksNothing) continue;
      const nome = normalizarPrograma(app);
      if (
        pedeSempre(app) ||
        !current.jocaComputerUseApps.some((guardada) => normalizarPrograma(guardada) === nome)
      ) {
        unallowed.push(app);
      }
    }
    const withMouse = borrowsMouse ? unallowed.filter(pedeSempre) : [];
    const asked = unallowed.filter((app) => !withMouse.includes(app));
    if (asked.length === 0) return withMouse;
    const listed = asked.map((app) => `«${app}»`).join(", ");
    const what = asked.length === 1 ? `a app ${listed}` : `as apps ${listed}`;
    const saved = asked.filter((app) => !pedeSempre(app));
    const answer = yield* McpClientInput.askApproval({
      key: "computer-app",
      state: `app:${asked.map(normalizarPrograma).join("+")}`,
      message:
        saved.length === 0
          ? `Deixar este chat usar ${what} com o rato e o teclado, só desta vez?`
          : `Deixar este chat usar ${what} com o rato e o teclado? ${
              saved.length === asked.length
                ? "Fica guardado"
                : `Só fica guardado ${saved.map((app) => `«${app}»`).join(", ")}`
            }; podes retirar em Definições → Máquinas e telemóvel → Utilização do computador.`,
    });
    if (answer === "asked") return false;
    if (answer !== "accepted") {
      return yield* fail(
        "capability_denied",
        answer === "unavailable"
          ? `${listed} is not allowed yet and this client cannot ask the user. The user can allow it in Settings → Machines and phone → Computer use.`
          : `The user did not allow using ${listed}. Do not try it another way.`,
      );
    }
    if (saved.length > 0) {
      const latest = yield* requireOn;
      yield* settings
        .updateSettings({
          jocaComputerUseApps: [...latest.jocaComputerUseApps, ...saved.map(normalizarPrograma)],
        })
        .pipe(Effect.mapError(() => fail("orchestration_error", "Could not save the approval.")));
    }
    return withMouse;
  });

  /**
   * The real mouse, asked each time and never saved: why, on which program and for how long.
   * `false` means the question went out.
   */
  const requireMouse = Effect.fn("computer.requireMouse")(function* (
    app: string,
    windowId: number,
    actions: string,
    others: ReadonlyArray<string>,
  ) {
    if (semPessoa(yield* McpInvocationContext.McpInvocationContext)) {
      return yield* fail(
        "capability_denied",
        "Nobody is watching a routine, a bot or a subagent, so it cannot borrow the mouse. Say you could not do it.",
      );
    }
    if (yield* fullAccess) return true;
    const answer = yield* McpClientInput.askApproval({
      key: "computer-mouse",
      state: `mouse:${windowId}:${actions}:${others.map(normalizarPrograma).join("+")}`,
      message: [
        `«${app}» só responde ao rato verdadeiro. Deixar este chat usar essa app com o teu rato por até 30 segundos, só nessa janela, para ${actions}? Se mexeres no rato, acaba logo.`,
        ...others.filter((other) => other !== app).map((other) => `Também vai usar «${other}».`),
      ].join(" "),
    });
    if (answer === "asked") return false;
    if (answer !== "accepted") {
      return yield* fail(
        "capability_denied",
        answer === "unavailable"
          ? "This client cannot ask the user for the mouse. Tell them what could not be done."
          : "The user did not lend the mouse. Do not try another way.",
      );
    }
    return true;
  });

  return { fullAccess, requireOn, requireApps, requireMouse };
});

export const layerStandard = McpToolAccess.toLayer(
  ComputerStandardToolkit,
  Effect.gen(function* () {
    const driver = yield* CuaDriver.CuaDriver;
    const control = yield* JocaControlo.JocaControlo;
    const platform = yield* HostProcess.Platform;
    const chat = yield* makeChatDoControlo;
    const { fullAccess, requireOn, requireApps, requireMouse } = yield* makeRequireApps;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    // The person wrote or spoke to a chat: what it had drawn comes down, and what it was about to
    // do on the computer waits until it reads them.
    yield* Stream.suspend(() => threads.streamDomainEvents).pipe(
      Stream.runForEach((event) =>
        event.type === "message.updated" &&
        event.payload.role === "user" &&
        event.payload.createdBy === "user"
          ? control
              .personSaid(event.payload.threadId, DateTime.toEpochMillis(event.payload.createdAt))
              .pipe(
                Effect.andThen(
                  control.clearDrawings(
                    event.payload.threadId,
                    DateTime.toEpochMillis(event.payload.createdAt),
                  ),
                ),
              )
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("computer control cannot watch for new messages", { cause }),
      ),
      Effect.forkScoped,
    );
    const snapshots = new Map<string, { readonly app: string; readonly windowId: number }>();
    const lastSnapshot = new Map<string, string>();

    // First use on this machine: one question below Full access, then the official installer at the pinned version.
    const requireDriver = Effect.gen(function* () {
      if (yield* driver.isInstalled) return true;
      const answer = (yield* fullAccess)
        ? "accepted"
        : yield* McpClientInput.askApproval({
            key: "computer-install",
            state: `install:${CuaDriver.CUA_DRIVER_VERSION}`,
            message: `Para usar o computador, o Joca Studio precisa de instalar o Cua Driver ${CuaDriver.CUA_DRIVER_VERSION} (open source, MIT) na tua pasta de utilizador. Instalar agora?`,
          });
      if (answer === "asked") return false;
      if (answer !== "accepted") {
        return yield* fail(
          "capability_denied",
          answer === "unavailable"
            ? "Cua Driver is not installed and this client cannot ask the user. Ask the user to use computer tools from a Joca Studio chat."
            : "The user did not allow installing Cua Driver.",
        );
      }
      yield* driver.install;
      return true;
    });

    const listWindows = Effect.fnUntraced(function* (since: number, session: string) {
      const answer = yield* driver.call("list_windows", {}, control.gate(since), session);
      return (Array.isArray(answer.windows) ? answer.windows : []) as DriverWindow[];
    });

    const known = (windows: ReadonlyArray<DriverWindow>): Janelas => ({
      snapshots,
      windows: windows.map((w) => ({
        pid: w.pid,
        windowId: w.window_id,
        app: appLabel(w),
        onScreen: w.is_on_screen !== false,
      })),
    });

    /** Checks every step and asks for every program before the first one runs. */
    const prepare = Effect.fn("computer.prepare")(function* (
      steps: ReadonlyArray<Passo>,
      since: number,
    ) {
      yield* requireOn;
      if (!(yield* requireDriver)) return undefined;
      for (const step of steps) {
        const why = refusal(step, platform);
        if (why !== undefined) return yield* fail("invalid_request", why);
      }
      const session = yield* driverSession;
      const windows = steps.some(
        ({ args }) => args.pid !== undefined || args.window_id !== undefined,
      )
        ? yield* listWindows(since, session)
        : [];
      const appPids = yield* control.appPids;
      if (
        windows.some(
          (w) =>
            isJocaStudio(w, appPids) &&
            steps.some(({ args }) => args.pid === w.pid || args.window_id === w.window_id),
        )
      ) {
        return yield* fail("capability_denied", "Agents cannot drive Joca Studio itself.");
      }
      const targets = [];
      for (const step of steps) {
        const target = stepTargets(step, known(windows));
        if (target === undefined) {
          return yield* fail(
            "invalid_request",
            "Unknown window. Call computer_observe on it first, then use the element_token it returns.",
          );
        }
        targets.push({ step, ...target });
      }
      const borrowing = targets.filter(({ step }) => pedeRato(step));
      const others = yield* requireApps(
        targets.flatMap(({ apps }) => apps),
        borrowing.length > 0,
      );
      if (others === false) return undefined;
      const [first] = borrowing;
      if (first !== undefined) {
        const { windowId, apps } = first;
        if (windowId === null || borrowing.some((target) => target.windowId !== windowId)) {
          return yield* fail("invalid_request", "The mouse is lent for one window at a time.");
        }
        const actions = [...new Set(borrowing.map(({ step }) => step.action))].join(", ");
        if (!(yield* requireMouse(apps.join(", "), windowId, actions, others))) return undefined;
      }
      return targets;
    });

    /**
     * One step at a time, never `run_steps`: Stop, a pause and the owner's choice of mode are read
     * between them, so what is still waiting never runs.
     */
    const run = Effect.fn("computer.run")(function* (
      targets: ReadonlyArray<{
        readonly step: Passo;
        readonly apps: ReadonlyArray<string>;
        readonly windowId: number | null;
      }>,
      since: number,
    ) {
      const { threadId, name } = yield* chat;
      const session = yield* driverSession;
      yield* control.open(threadId, name);
      yield* Effect.addFinalizer(() => control.answered(threadId));
      const answers: Array<Record<string, unknown>> = [];
      const borrowed = targets.find(({ step }) => pedeRato(step))?.windowId ?? undefined;
      if (borrowed !== undefined) {
        // Given back as soon as the call ends, however it ends.
        yield* Effect.addFinalizer(() => control.releaseMouse(threadId).pipe(Effect.ignore));
        // What the person wrote meanwhile comes first: their mouse stays with them.
        yield* control.unread(threadId);
        yield* control.takeMouse(threadId, borrowed);
      }
      for (const [index, target] of targets.entries()) {
        const { step, apps, windowId } = target;
        const aimed =
          step.action !== "launch_app" && (windowId !== null || typeof step.args.pid === "number");
        /** Shows where the step lands, with the chat's name. Only looks: it never moves the mouse. */
        const apontar = Effect.fnUntraced(function* (windows: ReadonlyArray<DriverWindow>) {
          const janela = windows.find((w) => w.window_id === windowId);
          if (windowId === null || janela?.bounds === undefined || janela.is_on_screen === false) {
            return;
          }
          yield* control.draw(threadId, {
            cursor: control.posicoes.doPasso(windowId, janela.bounds, step.args),
          });
        });
        /** The window may be another by now: its number or its process reused, or the app gone. */
        const confirm = Effect.gen(function* () {
          if (!aimed) return;
          const windows = yield* listWindows(since, session);
          // A browser tab may have turned into Joca Studio since it was read.
          const appPids = yield* control.appPids;
          if (windows.some((w) => w.window_id === windowId && isJocaStudio(w, appPids))) {
            return yield* fail("capability_denied", "Agents cannot drive Joca Studio itself.");
          }
          if (!stillSame(step, target, known(windows).windows)) {
            return yield* fail(
              "invalid_request",
              "The window changed since it was checked. Read it again with computer_observe.",
            );
          }
          yield* apontar(windows);
        });
        const answer = yield* Effect.gen(function* () {
          const mode = yield* control.update(threadId, {
            target: { app: apps.join(", "), windowId },
          });
          const why = refusedInMode(step, mode ?? "separate", platform);
          if (why !== undefined) return yield* fail("capability_denied", why);
          yield* control.gate(since);
          yield* control.unread(threadId);
          yield* confirm;
          // Once more after a pause: the owner was in that window, so it may have changed.
          const guard = control.gate(since).pipe(
            Effect.tap(() => control.unread(threadId)),
            Effect.flatMap((waited) => (waited ? confirm : Effect.void)),
          );
          if (!pedeRato(step) || borrowed === undefined) {
            return yield* driver.call(step.action, step.args, guard, session);
          }
          return yield* control.withMouse(
            threadId,
            driver.call(
              step.action,
              step.args,
              guard.pipe(Effect.andThen(control.mouseGate(threadId, borrowed))),
              session,
            ),
          );
        }).pipe(
          Effect.mapError((error) =>
            targets.length === 1
              ? error
              : fail(
                  error.code,
                  `Step ${index + 1} of ${targets.length} failed, ${index} ran. ${error.message}`,
                ),
          ),
        );
        if (step.action === "launch_app") {
          // The new window is watched from here on.
          const [opened] = (Array.isArray(answer.windows) ? answer.windows : []) as DriverWindow[];
          if (opened !== undefined) {
            yield* control.update(threadId, {
              target: { app: apps.join(", "), windowId: opened.window_id },
            });
          }
        }
        answers.push(answer);
      }
      const text = yield* asText(answers.length === 1 ? answers[0] : answers, 8000);
      return {
        text: (yield* control.askExpired(threadId))
          ? `${JocaControlo.PEDIDO_EXPIRADO}\n${text}`
          : text,
      };
    }, Effect.scoped);

    return {
      computer_observe: McpToolAccess.readsAsCaller((input) =>
        Effect.gen(function* () {
          const since = yield* control.start;
          yield* requireOn;
          if (!(yield* requireDriver)) return WAITING;
          const session = yield* driverSession;
          const windows = yield* listWindows(since, session);
          const appPids = yield* control.appPids;
          if (input.pid === undefined) return { text: formatWindows(windows, appPids) };
          // A minimised window on Windows is not listed, but it can still be read by its pid.
          const window =
            janelaDe(windows, input.pid, input.windowId) ??
            windows.find(
              (w) =>
                w.pid === input.pid &&
                (input.windowId === undefined || w.window_id === input.windowId),
            );
          if (window === undefined) {
            return yield* fail(
              "invalid_request",
              `No open window for pid ${input.pid}. Call computer_observe without pid to list them.`,
            );
          }
          if (isJocaStudio(window, appPids)) {
            return yield* fail("capability_denied", "Agents cannot read Joca Studio itself.");
          }
          if (!(yield* requireApps([appLabel(window)]))) return WAITING;
          const key = `${window.pid}:${window.window_id}:${session}:${input.query ?? ""}`;
          const previous = input.full === true ? undefined : lastSnapshot.get(key);
          const answer = yield* driver.call(
            "get_window_state",
            {
              pid: window.pid,
              window_id: window.window_id,
              include_screenshot: false,
              ...(input.query === undefined
                ? { max_elements: DEFAULT_MAX_ELEMENTS }
                : { query: input.query }),
              ...(previous === undefined ? {} : { since: previous }),
            },
            control.gate(since),
            session,
          );
          control.posicoes.leu(window.window_id, answer, input.query !== undefined);
          const snapshotId =
            typeof answer.snapshot_id === "string" ? answer.snapshot_id : undefined;
          if (snapshotId !== undefined) {
            snapshots.set(snapshotId, { app: appLabel(window), windowId: window.window_id });
            lastSnapshot.set(key, snapshotId);
          }
          const tree = treeText(answer);
          const notes = [
            `app=${appLabel(window)} pid=${window.pid} windowId=${window.window_id} snapshotId=${snapshotId ?? "unknown"}`,
            answer.truncated === true
              ? `Showing the first ${DEFAULT_MAX_ELEMENTS} elements. Pass query to find others.`
              : "",
          ].filter(Boolean);
          return { text: [...notes, tree].join("\n"), ...(snapshotId ? { snapshotId } : {}) };
        }),
      ),
      computer_act: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const since = yield* control.start;
          const targets = yield* prepare([input], since);
          return targets === undefined ? WAITING : yield* run(targets, since);
        }),
      ),
      computer_annotate: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          // Taking drawings down needs no window, no program and nobody watching.
          if (input.marks.length === 0) {
            const { threadId } = yield* chat;
            yield* control.clearDrawings(threadId);
            return { text: "Cleared your drawings." };
          }
          if (semPessoa(yield* McpInvocationContext.McpInvocationContext)) {
            return yield* fail(
              "capability_denied",
              "Nobody is watching a routine, a bot or a subagent, so it cannot draw on the screen. Say you could not show it.",
            );
          }
          const since = yield* control.start;
          yield* requireOn;
          if (!(yield* requireDriver)) return WAITING;
          const session = yield* driverSession;
          const window = (yield* listWindows(since, session)).find(
            (w) =>
              w.pid === input.pid &&
              (input.windowId === undefined || w.window_id === input.windowId) &&
              w.is_on_screen !== false,
          );
          if (window?.bounds === undefined) {
            return yield* fail(
              "invalid_request",
              `No window on screen for pid ${input.pid}: it may be minimised or closed.`,
            );
          }
          if (isJocaStudio(window, yield* control.appPids)) {
            return yield* fail("capability_denied", "Agents cannot draw over Joca Studio itself.");
          }
          if (!(yield* requireApps([appLabel(window)]))) return WAITING;
          const marks: Array<JocaControlMark> = [];
          for (const [index, mark] of input.marks.entries()) {
            const token = mark.element_token?.split(":")[0];
            const lido = token === undefined || snapshots.get(token)?.windowId === window.window_id;
            const points = lido
              ? control.posicoes.daMarca(window.window_id, window.bounds, mark)
              : undefined;
            if (points === undefined || (mark.kind === "note" && !mark.label)) {
              return yield* fail(
                "invalid_request",
                `Mark ${index + 1} needs an element_token from this window's last computer_observe, or points inside that window (arrow, box and circle: two; note: one, and a label).`,
              );
            }
            marks.push({
              kind: mark.kind,
              points,
              ...(mark.label === undefined ? {} : { label: mark.label }),
            });
          }
          const { threadId, name } = yield* chat;
          const mode = yield* control.open(threadId, name);
          // The drawn window counts as the one being worked on: the user touching it pauses.
          yield* control.update(threadId, {
            target: { app: appLabel(window), windowId: window.window_id },
          });
          yield* control.gate(since);
          yield* control.draw(threadId, {
            marks,
            asked: input.userAsked === true,
            bounds: window.bounds,
            windowId: window.window_id,
          });
          return {
            text:
              mode === "together" || input.userAsked === true
                ? `Showing ${marks.length} on their screen. They stay after your turn until they clear them, send a message, move or close that window, or a minute passes.`
                : "Nothing is shown: you are in separate mode, so you draw only when the user asked you to show them (userAsked).",
          };
        }),
      ),
      computer_batch: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const since = yield* control.start;
          const targets = yield* prepare(input.steps, since);
          return targets === undefined ? WAITING : yield* run(targets, since);
        }),
      ),
      computer_window: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const since = yield* control.start;
          yield* requireOn;
          if (!(yield* requireDriver)) return WAITING;
          const session = yield* driverSession;
          const windows = yield* listWindows(since, session);
          const appPids = yield* control.appPids;
          const targets = [];
          for (const wanted of input.windows) {
            const window = windows.find(
              (w) =>
                w.pid === wanted.pid &&
                (wanted.windowId === undefined
                  ? w.is_on_screen !== false
                  : w.window_id === wanted.windowId),
            );
            if (window === undefined) {
              return yield* fail(
                "invalid_request",
                `No window for pid ${wanted.pid}. Call computer_observe without pid to list them.`,
              );
            }
            if (isJocaStudio(window, appPids)) {
              return yield* fail("capability_denied", "Agents cannot drive Joca Studio itself.");
            }
            const framed = [wanted.x, wanted.y, wanted.width, wanted.height].some(
              (value) => value !== undefined,
            );
            const moves = framed || wanted.slot !== undefined;
            if ((framed && wanted.slot !== undefined) || (!moves && wanted.front !== true)) {
              return yield* fail(
                "invalid_request",
                "Each window takes either a slot or x, y, width, height; or just front:true.",
              );
            }
            targets.push({ wanted, window, moves, app: appLabel(window) });
          }
          if (!(yield* requireApps(targets.map(({ app }) => app)))) return WAITING;
          const { threadId, name } = yield* chat;
          const together = (mode: string | undefined) =>
            mode === "together"
              ? Effect.void
              : Effect.fail(
                  fail(
                    "capability_denied",
                    "Windows are only arranged in together mode. Ask for it with joca_computer_session; only the user turns it on.",
                  ),
                );
          yield* together(yield* control.open(threadId, name));
          yield* Effect.addFinalizer(() => control.answered(threadId));
          /** Asked each time: a monitor may have left since. */
          const monitorsNow = Effect.map(control.monitors, porOrdem);
          let monitors = yield* monitorsNow;
          if (monitors.length === 0) {
            return yield* fail(
              "capability_denied",
              "Arranging windows works only on Windows for now.",
            );
          }
          const listed = () =>
            monitors
              .map(
                ({ x, y, width, height }, index) => `${index + 1} = ${x},${y} ${width}x${height}`,
              )
              .join("; ");
          const noMonitor = () =>
            fail(
              "invalid_request",
              input.monitor === undefined
                ? "No monitor is being reported right now. Try again."
                : `No monitor ${input.monitor}. Monitors: ${listed()}.`,
            );
          const chosen = input.monitor === undefined ? undefined : monitors[input.monitor - 1];
          if (input.monitor !== undefined && chosen === undefined) return yield* noMonitor();
          const done: Array<string> = [];
          for (const [index, { wanted, window, moves, app }] of targets.entries()) {
            const { pid, window_id: windowId } = window;
            const line = yield* Effect.gen(function* () {
              const mode = yield* control.update(threadId, { target: { app, windowId } });
              yield* together(mode);
              yield* control.gate(since);
              yield* control.unread(threadId);
              /** The window as it is now: its number or process may be another's, or a Joca tab. */
              const read = Effect.gen(function* () {
                const now = (yield* listWindows(since, session)).find(
                  (w) => w.window_id === windowId,
                );
                const own = yield* control.appPids;
                if (now !== undefined && isJocaStudio(now, own)) {
                  return yield* fail(
                    "capability_denied",
                    "Agents cannot drive Joca Studio itself.",
                  );
                }
                if (now === undefined || now.pid !== pid || appLabel(now) !== app) {
                  return yield* fail(
                    "invalid_request",
                    "The window changed since it was checked. List the windows again.",
                  );
                }
                return now;
              });
              // Once more after a pause: the owner was in that window, so it may have changed, and
              // they may have switched the chat to separate.
              const guardThen = <E, R>(more: Effect.Effect<void, E, R>) =>
                control.gate(since).pipe(
                  Effect.tap(() => control.unread(threadId)),
                  Effect.flatMap((waited) =>
                    waited
                      ? read.pipe(
                          Effect.andThen(control.update(threadId, { target: { app, windowId } })),
                          Effect.flatMap(together),
                          Effect.andThen(more),
                        )
                      : Effect.void,
                  ),
                );
              const guard = guardThen(Effect.void);
              let now = yield* read;
              let where = "";
              if (moves) {
                yield* control.arrange(threadId, windowId, pid);
                yield* Effect.gen(function* () {
                  now = yield* read;
                  const bounds = now.bounds;
                  if (bounds === undefined) {
                    return yield* fail("invalid_request", "The window's place could not be read.");
                  }
                  const place = Effect.gen(function* () {
                    monitors = yield* monitorsNow;
                    const used = monitors;
                    const monitor =
                      chosen === undefined
                        ? monitorDe(bounds, used)
                        : used.find((other) => sameFrame(other, chosen));
                    if (monitor === undefined) return yield* noMonitor();
                    const frame = aoAlcance(
                      wanted.slot === undefined
                        ? {
                            x: wanted.x ?? bounds.x,
                            y: wanted.y ?? bounds.y,
                            width: wanted.width ?? bounds.width,
                            height: wanted.height ?? bounds.height,
                          }
                        : noLugar(wanted.slot, monitor),
                      used,
                    );
                    yield* driver.call(
                      "set_window_frame",
                      { pid, window_id: windowId, ...frame },
                      guardThen(
                        Effect.gen(function* () {
                          const after = yield* monitorsNow;
                          if (
                            after.length !== used.length ||
                            !after.every((other, i) => sameFrame(other, used[i]!))
                          ) {
                            return yield* fail(
                              "invalid_request",
                              "The monitors changed while waiting. Try again.",
                            );
                          }
                        }),
                      ),
                      session,
                    );
                    return frame;
                  });
                  let frame = yield* place;
                  now = yield* read;
                  // Across monitors scaled differently the program resizes itself: asked once more.
                  if (!sameFrame(now.bounds, frame)) {
                    frame = yield* place;
                    now = yield* read;
                  }
                  control.posicoes.mudou(windowId);
                  for (const key of lastSnapshot.keys()) {
                    if (key.startsWith(`${pid}:${windowId}:`)) lastSnapshot.delete(key);
                  }
                  const at = now.bounds ?? frame;
                  where = ` at ${at.x},${at.y} ${at.width}x${at.height}`;
                }).pipe(Effect.ensuring(control.arranged(threadId, windowId)));
              }
              if (wanted.front === true) {
                yield* driver.call("bring_to_front", { pid, window_id: windowId }, guard, session);
              }
              return `${app} (windowId=${windowId})${where}${wanted.front === true ? " in front" : ""}.`;
            }).pipe(
              Effect.mapError((error) =>
                targets.length === 1
                  ? error
                  : fail(
                      error.code,
                      `Window ${index + 1} of ${targets.length} failed, ${index} done. ${error.message}`,
                    ),
              ),
            );
            done.push(line);
          }
          return {
            text: [
              ...done,
              `Monitors: ${listed()}.`,
              "Read a window again before acting in it. The user can put them back once your turn ends.",
            ].join("\n"),
          };
        }).pipe(Effect.scoped),
      ),
    };
  }),
);

export const layerScreenshot = McpToolAccess.toLayer(
  ComputerScreenshotToolkit,
  Effect.gen(function* () {
    const driver = yield* CuaDriver.CuaDriver;
    const control = yield* JocaControlo.JocaControlo;
    const { requireOn, requireApps } = yield* makeRequireApps;
    return {
      computer_screenshot: McpToolAccess.readsAsCaller((input) =>
        Effect.gen(function* () {
          const since = yield* control.start;
          yield* requireOn;
          if (!(yield* driver.isInstalled)) {
            return yield* fail(
              "capability_denied",
              "Call computer_observe first; it sets up computer use.",
            );
          }
          const session = yield* driverSession;
          const maxSize = input.maxSize ?? 1280;
          let windowId = input.windowId;
          let app = WHOLE_SCREEN;
          if (input.pid !== undefined) {
            const listed = yield* driver.call(
              "list_windows",
              { pid: input.pid },
              control.gate(since),
              session,
            );
            const windows = (Array.isArray(listed.windows) ? listed.windows : []) as DriverWindow[];
            const window = janelaDe(windows, input.pid, windowId);
            if (window === undefined) {
              return yield* fail("invalid_request", `No open window for pid ${input.pid}.`);
            }
            if (isJocaStudio(window, yield* control.appPids)) {
              return yield* fail("capability_denied", "Agents cannot see Joca Studio itself.");
            }
            windowId = window.window_id;
            app = appLabel(window);
          }
          if (!(yield* requireApps([app]))) {
            return yield* fail("capability_denied", WAITING.text);
          }
          const answer =
            input.pid === undefined
              ? yield* driver.call(
                  "get_desktop_state",
                  { max_image_dimension: maxSize },
                  control.gate(since),
                  session,
                )
              : yield* driver.call(
                  "get_window_state",
                  {
                    pid: input.pid,
                    window_id: windowId,
                    include_accessibility_tree: false,
                    max_image_dimension: maxSize,
                  },
                  control.gate(since),
                  session,
                );
          const data = answer.screenshot_png_b64;
          const width = answer.screenshot_width;
          const height = answer.screenshot_height;
          if (typeof data !== "string" || typeof width !== "number" || typeof height !== "number") {
            return yield* fail("orchestration_error", "Cua Driver returned no screenshot.");
          }
          if (input.pid !== undefined && windowId !== undefined) {
            control.posicoes.capturou(windowId, answer);
          }
          return {
            ...(input.pid === undefined ? {} : { pid: input.pid }),
            ...(windowId === undefined ? {} : { windowId }),
            ...(typeof answer.capture_id === "string" ? { captureId: answer.capture_id } : {}),
            screenshot: { mimeType: "image/png" as const, data, width, height },
          };
        }),
      ),
    };
  }),
);
