/**
 * Electron IPC handlers for screen recording: source/region picking, border overlay, small control
 * window sync (`joca:overlay-*`), 25 Hz global mouse/click tracking, Joca Browser password shield,
 * and streaming disk storage with crash recovery.
 */
// oxlint-disable effecttsgo/node-builtin-import -- locates desktop userData path for crash-safe recording drafts
import * as NodePath from "node:path";

import {
  JocaDesktopRecoverableRecording,
  JocaScreenBounds,
  JocaScreenCommand,
  JocaScreenSelection,
  JocaScreenSessionState,
  JocaScreenSource,
  JocaScreenTimeline,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { loadWindowsForegroundApi } from "../../electron/WindowsForeground.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { ouvirAtalho } from "../atalhos/atalhos.ts";
import { ouvirJanela, sincronizarJanela } from "../janela/janela.ts";
import {
  armScreenCaptureSource,
  clearArmedScreenCaptureSource,
  ensureDisplayMediaRequestHandler,
  type DisplayMediaFrameIdentity,
} from "./armarCaptura.ts";
import { criarAtalhosDoEcra } from "./atalhos.ts";
import { ScreenDraftStore } from "./armazenamento.ts";
import { channels } from "./canais.ts";
import { followWindow, windowHandleOf, type FollowedWindow } from "./janelaSeguida.ts";
import { createScreenBorderOverlay, pickScreenRegion } from "./moldura.ts";
import { criarOlhar, vigiarEcras, type EcrasQueAvisam } from "./partilha.ts";
import { criarSistemaDoOlhar } from "./partilhaSistema.ts";
import { createBrowserPrivacyShield } from "./privacidade.ts";
import { startScreenMouseTracker, type ScreenMouseTracker } from "./rato.ts";

const ChoosePayload = Schema.Struct({
  mode: Schema.Literals(["list", "region"]),
  hint: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});

const ChooseResult = Schema.Struct({
  sources: Schema.Array(JocaScreenSource),
  region: Schema.NullOr(
    Schema.Struct({
      bounds: JocaScreenBounds,
      displayId: Schema.String,
      scaleFactor: Schema.Finite,
    }),
  ),
});

const StartSessionPayload = Schema.Struct({
  sessionId: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(128)),
  threadId: Schema.NullOr(Schema.String),
  selection: JocaScreenSelection,
  outputWidth: Schema.Int.check(Schema.isGreaterThan(0)),
  outputHeight: Schema.Int.check(Schema.isGreaterThan(0)),
  mimeType: Schema.String.check(Schema.isMaxLength(100)),
  microphone: Schema.Boolean,
  labels: Schema.Struct({
    noMicrophone: Schema.String.check(Schema.isMaxLength(80)),
    mouseNotFollowed: Schema.String.check(Schema.isMaxLength(80)),
    title: Schema.String.check(Schema.isMaxLength(120)),
    pausedTitle: Schema.String.check(Schema.isMaxLength(120)),
    pause: Schema.String.check(Schema.isMaxLength(40)),
    resume: Schema.String.check(Schema.isMaxLength(40)),
    stop: Schema.String.check(Schema.isMaxLength(40)),
    send: Schema.String.check(Schema.isMaxLength(40)),
    marked: Schema.String.check(Schema.isMaxLength(120)),
  }),
});

const ChunkPayload = Schema.Struct({
  sessionId: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(128)),
  kind: Schema.Literals(["video", "audio"]),
  dataBase64: Schema.String,
  durationMs: Schema.Number,
});

const CommandPayload = Schema.Struct({
  sessionId: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(128)),
  command: JocaScreenCommand,
  /** With `start`: when the video's first moment happened, in milliseconds since 1970. */
  atEpochMs: Schema.optionalKey(Schema.Finite),
});

const FinishResult = Schema.NullOr(
  Schema.Struct({
    videoPath: Schema.String,
    audioPath: Schema.NullOr(Schema.String),
    timelinePath: Schema.String,
    timeline: JocaScreenTimeline,
    bytes: Schema.Int,
  }),
);

const ReadDraftChunkPayload = Schema.Struct({
  sessionId: Schema.String.check(Schema.isMinLength(4), Schema.isMaxLength(128)),
  kind: Schema.Literals(["video", "audio", "timeline"]),
  offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  length: Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(4 * 1024 * 1024)),
});

const LookPayload = Schema.Struct({
  sourceId: Schema.String.check(Schema.isMaxLength(200)),
  /** The screen or area pictured; null for a window. */
  area: Schema.NullOr(JocaScreenBounds),
});

const Zona = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});

const LookResult = Schema.Struct({
  tapar: Schema.Array(Zona),
  ponteiro: Schema.NullOr(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
  proibido: Schema.Boolean,
  ecrasMudaram: Schema.optionalKey(Schema.Boolean),
});

const ReadDraftChunkResult = Schema.Struct({
  dataBase64: Schema.String,
  nextOffset: Schema.NullOr(Schema.Int),
  totalBytes: Schema.Int,
});

interface ActiveDesktopSession {
  readonly sessionId: string;
  readonly selection: JocaScreenSelection;
  readonly labels: (typeof StartSessionPayload.Type)["labels"];
  readonly tracker: ScreenMouseTracker;
  readonly followed: FollowedWindow | null;
  /** What the person should know while recording, already in their language. */
  readonly notices: ReadonlyArray<string>;
  paused: boolean;
  /** A moment was just marked with the shortcut: the bar says so for a while. */
  marked?: boolean;
  revision: number;
  forgetPage?: () => void;
}

const toWholeBounds = (bounds: JocaScreenBounds): JocaScreenBounds => ({
  x: Math.round(bounds.x),
  y: Math.round(bounds.y),
  width: Math.max(1, Math.round(bounds.width)),
  height: Math.max(1, Math.round(bounds.height)),
});

export const installIpc = Effect.gen(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const scope = yield* Scope.Scope;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  const draftsRoot = NodePath.join(Electron.app.getPath("userData"), "joca-ecra-drafts");
  const draftStore = new ScreenDraftStore(draftsRoot);
  const border = createScreenBorderOverlay();
  const privacyShield = createBrowserPrivacyShield();

  let active: ActiveDesktopSession | null = null;
  let armedShieldFiber: Fiber.Fiber<void> | null = null;

  // The screen shared in a voice conversation: it holds the shield on its own, beside a recording.
  const doSistema = criarSistemaDoOlhar(environment.platform);
  const olharDoEcra = criarOlhar(doSistema.sistema);
  let largarPagina: (() => void) | null = null;
  let ecrasMudaram = false;
  const destapar = async () => {
    if (largarPagina === null) await privacyShield.disable();
  };
  const acabarPartilha = async () => {
    if (largarPagina === null) return;
    largarPagina();
    largarPagina = null;
    doSistema.acabar();
    if (!active) await privacyShield.disable();
  };

  const cancelArmedShieldTimer = () => {
    const fiber = armedShieldFiber;
    armedShieldFiber = null;
    if (fiber !== null) runFork(Fiber.interrupt(fiber));
  };

  const emitState = (state: JocaScreenSessionState) => {
    runFork(
      Effect.map(electronWindow.main, (main) => {
        if (Option.isSome(main) && !main.value.isDestroyed()) {
          main.value.webContents.send(channels.state, state);
        }
      }),
    );
  };

  const syncSmallWindow = (session: ActiveDesktopSession, ended = false) => {
    session.revision += 1;
    sincronizarJanela(
      {
        sessionId: session.sessionId,
        revision: session.revision,
        owner: "ecra",
        modes: ended ? [] : ["recording"],
        target: session.selection.label,
        paused: session.paused,
        view: {
          title: session.paused
            ? session.labels.pausedTitle
            : session.marked
              ? session.labels.marked
              : session.labels.title,
          detail: [...session.notices, session.selection.label.slice(0, 120)].join(" · "),
          elapsedMs: session.tracker.elapsedMs(),
          buttons: ended
            ? []
            : [
                {
                  action: session.paused ? "resume" : "pause",
                  label: session.paused ? session.labels.resume : session.labels.pause,
                  tone: "plain",
                },
                { action: "stop", label: session.labels.stop, tone: "plain" },
                { action: "send", label: session.labels.send, tone: "primary" },
              ],
        },
      },
      "principal",
    );
  };

  const stopActiveCleanup = async (
    finalizeStatus: "reviewing" | "finished" | "discard",
  ): Promise<typeof FinishResult.Type> => {
    const current = active;
    active = null;
    clearArmedScreenCaptureSource();
    border.hide();
    await destapar();
    if (!current) return null;
    current.forgetPage?.();
    syncSmallWindow(current, true);
    current.tracker.end();
    const timeline = current.tracker.stop();
    current.followed?.stop();
    if (finalizeStatus === "discard") {
      draftStore.discardDraft(current.sessionId);
      return null;
    }
    let finalized: ReturnType<typeof draftStore.finalizeDraft>;
    try {
      finalized = draftStore.finalizeDraft(current.sessionId, timeline, finalizeStatus);
    } catch {
      // On a full disk the page still has the video in memory, and gets the mouse this way.
      return { videoPath: "", audioPath: null, timelinePath: "", timeline, bytes: 0 };
    }
    return {
      videoPath: finalized.videoPath,
      audioPath: finalized.audioPath,
      timelinePath: finalized.timelinePath,
      timeline,
      bytes: finalized.manifest.bytes,
    };
  };

  // Forward small-window button clicks (Pause/Resume, Stop, Send) back to the active session.
  const unsubscribeWindow = ouvirJanela((overlayState) => {
    if (!active || overlayState.sessionId !== active.sessionId || !overlayState.action) return;
    const action = overlayState.action;
    if (action === "pause" || action === "resume") {
      if (action === "pause") {
        active.paused = true;
        active.tracker.pause();
      } else {
        active.paused = false;
        active.tracker.resume();
      }
      border.setPaused(active.paused);
      syncSmallWindow(active);
      emitState({
        sessionId: active.sessionId,
        phase: active.paused ? "paused" : "recording",
        selection: active.selection,
        elapsedMs: active.tracker.elapsedMs(),
        paused: active.paused,
        revision: active.revision,
        action,
      });
    } else if (action === "stop" || action === "send" || action === "cancel") {
      active.tracker.end();
      active.revision += 1;
      emitState({
        sessionId: active.sessionId,
        phase: action === "cancel" ? "idle" : "reviewing",
        selection: active.selection,
        elapsedMs: active.tracker.elapsedMs(),
        paused: active.paused,
        revision: active.revision,
        action,
      });
    }
  });

  let markSignal: Fiber.Fiber<void> | null = null;
  const mark = (session: ActiveDesktopSession) => {
    session.tracker.mark();
    if (session.paused) return;
    if (markSignal !== null) runFork(Fiber.interrupt(markSignal));
    session.marked = true;
    syncSmallWindow(session);
    markSignal = runFork(
      Effect.sleep("1500 millis").pipe(
        Effect.andThen(
          Effect.sync(() => {
            if (active !== session) return;
            session.marked = false;
            syncSmallWindow(session);
          }),
        ),
      ),
    );
  };

  const shortcuts = criarAtalhosDoEcra({
    ativa: () => {
      const session = active;
      return session === null
        ? null
        : { sessionId: session.sessionId, tracker: { mark: () => mark(session) } };
    },
    revelar: () =>
      runFork(
        Effect.flatMap(electronWindow.main, (main) =>
          Option.isSome(main) ? electronWindow.reveal(main.value) : Effect.void,
        ),
      ),
  });
  const unsubscribeRecord = ouvirAtalho("joca.screen.record", shortcuts.aoAtalho);
  const unsubscribeMark = ouvirAtalho("joca.screen.mark", shortcuts.aoAtalho);

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unsubscribeRecord();
      unsubscribeMark();
      unsubscribeWindow();
      cancelArmedShieldTimer();
      clearArmedScreenCaptureSource();
      largarPagina?.();
      doSistema.acabar();
      border.destroy();
      void privacyShield.disable();
      if (active) {
        syncSmallWindow(active, true);
        active.tracker.stop();
        active.followed?.stop();
        active = null;
      }
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.choose,
      payload: ChoosePayload,
      result: ChooseResult,
      handler: Effect.fn("joca.ecra.ipc.choose")(function* ({ mode, hint }) {
        if (mode === "region") {
          const picked = yield* Effect.promise(() =>
            pickScreenRegion(hint ?? "Drag a rectangle on the screen. Press Esc to cancel."),
          );
          return {
            sources: [],
            region: picked
              ? {
                  bounds: picked.region,
                  displayId: picked.displayId,
                  scaleFactor: picked.scaleFactor,
                }
              : null,
          };
        }
        const displays = Electron.screen.getAllDisplays();
        const rawSources = yield* Effect.promise(() =>
          Electron.desktopCapturer.getSources({
            types: ["screen", "window"],
            thumbnailSize: { width: 320, height: 180 },
            fetchWindowIcons: false,
          }),
        );
        const sources = rawSources.map((src) => {
          const isScreen = src.id.startsWith("screen:");
          const display = isScreen
            ? (displays.find((d) => String(d.id) === src.display_id) ?? displays[0])
            : undefined;
          const thumb = src.thumbnail.isEmpty() ? undefined : src.thumbnail.toDataURL();
          return {
            id: src.id,
            // One long title must not make the whole list invalid.
            name: (src.name || (isScreen ? "Screen" : "Window")).slice(0, 200),
            kind: isScreen ? ("screen" as const) : ("window" as const),
            ...(src.display_id ? { displayId: src.display_id } : {}),
            ...(display
              ? {
                  bounds: {
                    x: Math.round(display.bounds.x),
                    y: Math.round(display.bounds.y),
                    width: Math.max(1, Math.round(display.bounds.width)),
                    height: Math.max(1, Math.round(display.bounds.height)),
                  },
                  scaleFactor: display.scaleFactor || 1,
                }
              : {}),
            ...(thumb ? { thumbnailDataUrl: thumb } : {}),
          };
        });
        return { sources, region: null };
      }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.armSource,
      payload: Schema.Struct({ sourceId: Schema.String }),
      result: Schema.Boolean,
      handler: Effect.fn("joca.ecra.ipc.armSource")(function* ({ sourceId }, event) {
        if (!event) return false;
        const sender = Electron.webContents.fromId(event.sender.id);
        if (!sender || sender.isDestroyed()) return false;
        const senderFrame =
          typeof event.senderFrame === "object" &&
          event.senderFrame !== null &&
          "frameTreeNodeId" in event.senderFrame
            ? (event.senderFrame as DisplayMediaFrameIdentity)
            : null;
        // Install display-media handler on the requesting window's session immediately so screen
        // recording works even if the user never recorded a Joca Browser tab before.
        ensureDisplayMediaRequestHandler(sender.session);
        const ok = armScreenCaptureSource(sourceId, senderFrame, sender.mainFrame);
        if (!ok) return false;
        // Enable password masking BEFORE getDisplayMedia begins so no frame can show secrets.
        yield* Effect.promise(() => privacyShield.enable());
        cancelArmedShieldTimer();
        armedShieldFiber = yield* Effect.sleep("20 seconds").pipe(
          Effect.andThen(
            Effect.promise(async () => {
              armedShieldFiber = null;
              if (!active) await destapar();
            }),
          ),
          Effect.forkIn(scope),
        );
        return true;
      }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.share,
      payload: Schema.Struct({ on: Schema.Boolean }),
      result: Schema.Boolean,
      handler: Effect.fn("joca.ecra.ipc.share")(function* ({ on }, event) {
        yield* Effect.promise(acabarPartilha);
        if (!on) return true;
        const page = event ? Electron.webContents.fromId(event.sender.id) : undefined;
        if (!page || page.isDestroyed()) return false;
        // A page that reloads or crashes stops sharing without saying so.
        const saiu = () => void acabarPartilha();
        page.on("did-navigate", saiu);
        page.on("render-process-gone", saiu);
        page.on("destroyed", saiu);
        ecrasMudaram = false;
        const largarEcras = vigiarEcras(
          Electron.screen as unknown as EcrasQueAvisam,
          () => (ecrasMudaram = true),
        );
        largarPagina = () => {
          largarEcras();
          page.off("did-navigate", saiu);
          page.off("render-process-gone", saiu);
          page.off("destroyed", saiu);
        };
        doSistema.comecar();
        yield* Effect.promise(() => privacyShield.enable());
        return true;
      }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.look,
      payload: LookPayload,
      result: LookResult,
      handler: ({ sourceId, area }) =>
        Effect.promise(async () => {
          const recusa = { tapar: [], ponteiro: null, proibido: true };
          if (largarPagina === null) return recusa;
          const visto = await olharDoEcra(sourceId, area);
          // Asked after the reading: a screen that changed while it was made counts too.
          return ecrasMudaram ? { ...recusa, ecrasMudaram } : visto;
        }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.startSession,
      payload: StartSessionPayload,
      result: JocaScreenSessionState,
      handler: Effect.fn("joca.ecra.ipc.startSession")(function* (input, event) {
        cancelArmedShieldTimer();
        if (active) {
          yield* Effect.promise(() => stopActiveCleanup("reviewing"));
        }
        yield* Effect.sync(() =>
          draftStore.startDraft({
            sessionId: input.sessionId,
            threadId: input.threadId,
            width: input.outputWidth,
            height: input.outputHeight,
            mimeType: input.mimeType,
            label: input.selection.label,
          }),
        ).pipe(
          // Nothing will be recorded, so nobody else would uncover the password fields.
          Effect.onError(() => Effect.promise(destapar)),
        );
        yield* Effect.promise(() => privacyShield.enable());
        const isWindow = input.selection.kind === "window";
        const followed = isWindow
          ? yield* Effect.promise(() =>
              followWindow(environment.platform, input.selection.surfaceId),
            )
          : null;
        const region = isWindow ? (followed?.bounds() ?? null) : input.selection.region;
        if (region) border.show(region, false);
        const emPixeis = followed?.pixeis;
        const tracker = startScreenMouseTracker({
          // The pointer is on one screen, so its own conversion is exact.
          cursor: emPixeis
            ? () => Electron.screen.dipToScreenPoint(Electron.screen.getCursorScreenPoint())
            : () => Electron.screen.getCursorScreenPoint(),
          windows: environment.platform === "win32" ? loadWindowsForegroundApi() : null,
          region: () => {
            if (!isWindow) return region;
            // One reading of the window serves the pointer and the border.
            const pixeis = emPixeis?.() ?? null;
            const now = emPixeis
              ? pixeis && Electron.screen.screenToDipRect(null, pixeis)
              : (followed?.bounds() ?? null);
            if (followed) border.follow(now);
            return emPixeis ? pixeis : now;
          },
          windowHandle: isWindow ? windowHandleOf(input.selection.surfaceId) : undefined,
          outputWidth: input.outputWidth,
          outputHeight: input.outputHeight,
          initialWindowTitle: input.selection.label,
          onSample: (sample) =>
            draftStore.appendTimelineEntry(input.sessionId, { kind: "sample", data: sample }),
          onClick: (click) =>
            draftStore.appendTimelineEntry(input.sessionId, { kind: "click", data: click }),
        });
        const session: ActiveDesktopSession = {
          sessionId: input.sessionId,
          selection: region
            ? { ...input.selection, region: toWholeBounds(region) }
            : input.selection,
          labels: input.labels,
          tracker,
          followed,
          notices: [
            ...(input.microphone ? [] : [input.labels.noMicrophone]),
            ...(region ? [] : [input.labels.mouseNotFollowed]),
          ],
          paused: false,
          revision: 1,
        };
        active = session;
        // A page that reloads or crashes stops recording without saying so: keep the draft and
        // take the frame, the small window and the mouse tracking away.
        const page = event ? Electron.webContents.fromId(event.sender.id) : undefined;
        const pageGone = () => {
          if (active === session) void stopActiveCleanup("reviewing");
        };
        page?.on("did-navigate", pageGone);
        page?.on("render-process-gone", pageGone);
        page?.on("destroyed", pageGone);
        session.forgetPage = () => {
          page?.off("did-navigate", pageGone);
          page?.off("render-process-gone", pageGone);
          page?.off("destroyed", pageGone);
        };
        syncSmallWindow(session, false);
        const state: JocaScreenSessionState = {
          sessionId: session.sessionId,
          phase: "recording",
          selection: session.selection,
          elapsedMs: 0,
          paused: false,
          revision: session.revision,
        };
        emitState(state);
        return state;
      }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.chunk,
      payload: ChunkPayload,
      result: Schema.Struct({ bytes: Schema.Int }),
      handler: (input) =>
        Effect.sync(() => {
          const bytes = Buffer.from(input.dataBase64, "base64");
          if (input.kind === "video") {
            const manifest = draftStore.appendVideoChunk(input.sessionId, bytes, input.durationMs);
            return { bytes: manifest.bytes };
          }
          draftStore.appendAudioChunk(input.sessionId, bytes);
          return { bytes: bytes.byteLength };
        }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.command,
      payload: CommandPayload,
      result: Schema.NullOr(JocaScreenSessionState),
      handler: Effect.fn("joca.ecra.ipc.command")(function* ({ sessionId, command, atEpochMs }) {
        if (!active || active.sessionId !== sessionId) return null;
        // The page is telling, not being told: answering with an event would stop it twice.
        if (command === "start" || command === "stop") {
          if (command === "stop") active.tracker.end();
          else if (atEpochMs !== undefined) active.tracker.begin(atEpochMs);
          return {
            sessionId,
            phase: "recording",
            selection: active.selection,
            elapsedMs: active.tracker.elapsedMs(),
            paused: active.paused,
            revision: active.revision,
          } satisfies JocaScreenSessionState;
        }
        if (command === "pause") {
          active.paused = true;
          active.tracker.pause();
          border.setPaused(true);
          syncSmallWindow(active);
        } else if (command === "resume") {
          active.paused = false;
          active.tracker.resume();
          border.setPaused(false);
          syncSmallWindow(active);
        } else if (command === "cancel") {
          const selection = active.selection;
          const elapsedMs = active.tracker.elapsedMs();
          const revision = active.revision + 1;
          yield* Effect.promise(() => stopActiveCleanup("discard"));
          const state: JocaScreenSessionState = {
            sessionId,
            phase: "idle",
            selection,
            elapsedMs,
            paused: false,
            revision,
            action: "cancel",
          };
          emitState(state);
          return state;
        }
        const state: JocaScreenSessionState = {
          sessionId: active.sessionId,
          phase: active.paused ? "paused" : "recording",
          selection: active.selection,
          elapsedMs: active.tracker.elapsedMs(),
          paused: active.paused,
          revision: active.revision,
          action: command,
        };
        emitState(state);
        return state;
      }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.finishSession,
      payload: Schema.Struct({
        sessionId: Schema.String,
        status: Schema.Literals(["reviewing", "finished", "discard"]),
      }),
      result: FinishResult,
      handler: Effect.fn("joca.ecra.ipc.finishSession")(function* ({ sessionId, status }) {
        if (!active || active.sessionId !== sessionId) return null;
        const result = yield* Effect.promise(() => stopActiveCleanup(status));
        shortcuts.acabou(sessionId);
        return result;
      }),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.recover,
      payload: Schema.Void,
      result: Schema.Array(JocaDesktopRecoverableRecording),
      handler: Effect.fn("joca.ecra.ipc.recover")(() =>
        Effect.sync(() =>
          draftStore.listRecoverable().filter((draft) => draft.sessionId !== active?.sessionId),
        ),
      ),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.discardDraft,
      payload: Schema.Struct({ sessionId: Schema.String }),
      result: Schema.Boolean,
      handler: Effect.fn("joca.ecra.ipc.discardDraft")(({ sessionId }) =>
        Effect.sync(() => draftStore.discardDraft(sessionId)),
      ),
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.readDraftChunk,
      payload: ReadDraftChunkPayload,
      result: ReadDraftChunkResult,
      handler: Effect.fn("joca.ecra.ipc.readDraftChunk")((input) =>
        Effect.sync(() =>
          draftStore.readFileSlice(input.sessionId, input.kind, input.offset, input.length),
        ),
      ),
    }),
  );
});
