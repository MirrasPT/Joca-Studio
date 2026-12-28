// Quem está a usar este computador. Antes de cada ação o servidor lê o que o dono
// mandou (ficheiro escrito pela app de computador) e, sem a app para lhe dar o «Parar», não começa.
import {
  JOCA_CONTROL_OWNER_FILE,
  jocaControlAsksTogether,
  jocaControlMode,
  type JocaControlDesktopPedido,
  type JocaControlDesktopResposta,
  type JocaControlDraw,
  type JocaControlMode,
  type JocaControlMonitor,
  type JocaControlMouseStep,
  JocaControlOwner,
  type JocaControlSession,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";
import * as DesktopBrowserChannel from "../../preview/DesktopBrowserChannel.ts";
import * as PreviewAgentActivity from "../../preview/PreviewAgentActivity.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { criarPosicoes, type Posicoes } from "../computador/posicoes.ts";
import * as JocaPermissoes from "../permissoes/JocaPermissoes.ts";

const PARADO =
  "The user pressed Stop. Computer control stays off until they resume it. Do not try again or use another way; tell them what was left to do.";
const SUSPENSO =
  "The user stopped everything. Do not use the computer until they resume the assistants.";
const EM_USO =
  "The user is using that window right now. Stop here and tell them you are waiting for them.";
const DISSE_MAIS =
  "The user just said something new, so nothing more was done. Read their message first, then carry on or change course.";

/** How long a paused action waits for the owner to finish before giving up. */
const ESPERA_MAXIMA = 30_000;
const ESPERA = 250;

const SEM_ORDENS: JocaControlOwner = { stops: 0, stopped: false, paused: false, modes: {} };
const decodeOwner = Schema.decodeUnknownEffect(Schema.fromJsonString(JocaControlOwner));

/** Told once, to the chat whose request to work together ended with its turn. */
export const PEDIDO_EXPIRADO =
  "Your earlier request to work together expired: your turn ended before the user answered, so it left their screen.";

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });

const semDesktop = (resposta: JocaControlDesktopResposta) =>
  resposta.reason === "shortcut"
    ? `Computer control cannot start: another program uses the stop shortcut ${resposta.shortcut ?? ""}. Ask the user to pick another one in Settings → Computer use, then try again.`
    : resposta.reason === "window"
      ? "That window was not moved: where it is could not be remembered to put it back."
      : resposta.reason === "mouse"
        ? "The mouse is not lent: the user stopped it or moved it, the time ran out, or this computer cannot tell when they use it. Tell them; do not ask again right away."
        : resposta.reason === "file"
          ? "Computer control cannot start: the desktop app could not save the stop order on this computer. Tell the user."
          : "Computer control needs the Joca Studio desktop app on this computer, so the user can always stop it. Ask the user to open it.";

export class JocaControlo extends Context.Service<
  JocaControlo,
  {
    /** Read when a call starts: the Stop count `gate` compares with. Fails while stopped. */
    readonly start: Effect.Effect<number, OrchestratorMcpFailure>;
    /**
     * Run right before acting. Fails after a Stop pressed since `since`, even if already resumed,
     * and waits while the owner is using the window. True: it had to wait.
     */
    readonly gate: (since: number) => Effect.Effect<boolean, OrchestratorMcpFailure>;
    /** A message of the person, sent at `sentAt`, to a chat that may be using the computer. */
    readonly personSaid: (threadId: ThreadId, sentAt: number) => Effect.Effect<void>;
    /**
     * Run right before acting: fails while there is something the person said that the agent,
     * which decided this action before, has not read.
     */
    readonly unread: (threadId: ThreadId) => Effect.Effect<void, OrchestratorMcpFailure>;
    /** An acting call ends: what was said during it reaches the agent with its result. */
    readonly answered: (threadId: ThreadId) => Effect.Effect<void>;
    /**
     * The chat's session, opened only if the desktop can offer Stop. `mode` is what the agent asks
     * for: only the owner turns «together» on. Answers the mode in force.
     */
    readonly open: (
      threadId: ThreadId,
      name: string,
      mode?: JocaControlMode,
    ) => Effect.Effect<JocaControlMode, OrchestratorMcpFailure>;
    /** Tells the desktop which window the chat is on; answers the mode in force. */
    readonly update: (
      threadId: ThreadId,
      patch: { readonly target: JocaControlSession["target"] },
    ) => Effect.Effect<JocaControlMode | undefined, OrchestratorMcpFailure>;
    readonly close: (threadId: ThreadId) => Effect.Effect<void>;
    /** Whether the chat's request to work together ended unanswered with its turn. True once. */
    readonly askExpired: (threadId: ThreadId) => Effect.Effect<boolean>;
    /** The desktop app's processes: Joca Studio, whatever its windows call themselves. */
    readonly appPids: Effect.Effect<ReadonlySet<number>>;
    /** Borrows the real mouse for one window, once the owner said yes and let go of it. */
    readonly takeMouse: (
      threadId: ThreadId,
      windowId: number,
    ) => Effect.Effect<void, OrchestratorMcpFailure>;
    /** One action with the borrowed mouse, told apart from the owner's own moves. */
    readonly withMouse: <A, E, R>(
      threadId: ThreadId,
      action: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | OrchestratorMcpFailure, R>;
    /** Run right before such an action: fails unless the desktop's file still lends it. */
    readonly mouseGate: (
      threadId: ThreadId,
      windowId: number,
    ) => Effect.Effect<void, OrchestratorMcpFailure>;
    readonly releaseMouse: (threadId: ThreadId) => Effect.Effect<void>;
    /** Where things are on screen, as last read: the cursor and the drawings are placed with it. */
    readonly posicoes: Posicoes;
    /**
     * Shows the cursor or the marks of a chat that holds the computer. The desktop decides whether
     * they may be seen, and drops them when the chat stops being in control.
     */
    readonly draw: (
      threadId: ThreadId,
      draw: Omit<JocaControlDraw, "threadId">,
    ) => Effect.Effect<void>;
    /**
     * Takes a chat's drawings down, the ones left after its turn too. With `sentAt`, a message of
     * the person: only drawings made before it.
     */
    readonly clearDrawings: (threadId: ThreadId, sentAt?: number) => Effect.Effect<void>;
    /**
     * The monitors windows may be arranged on, asked of the desktop now; none where the app cannot
     * put them back.
     */
    readonly monitors: Effect.Effect<ReadonlyArray<JocaControlMonitor>, OrchestratorMcpFailure>;
    /**
     * Run before moving a window: the desktop remembers where it was, so the person can put it
     * back, and takes it out of minimised or maximised.
     */
    readonly arrange: (
      threadId: ThreadId,
      windowId: number,
      pid: number,
    ) => Effect.Effect<void, OrchestratorMcpFailure>;
    /** Run after moving it: the desktop notes where it was left. */
    readonly arranged: (threadId: ThreadId, windowId: number) => Effect.Effect<void>;
  }
>()("t3/joca/controlo/JocaControlo") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const desktop = yield* DesktopBrowserChannel.DesktopBrowserChannel;
  const activity = yield* PreviewAgentActivity.PreviewAgentActivity;
  const permissoes = yield* Effect.serviceOption(JocaPermissoes.JocaPermissoes);
  const assistentes = yield* Effect.serviceOption(JocaAssistentes.JocaAssistentes);
  const random = yield* SecureRandom.SecureRandom;
  const ownerFile = path.join(config.stateDir, JOCA_CONTROL_OWNER_FILE);
  const sessions = new Map<ThreadId, JocaControlSession>();
  const lock = yield* Semaphore.make(1);
  /** Chats that drove the computer in this turn: what the owner picked for them ends with it. */
  const drove = new Set<ThreadId>();
  /** Chats whose request ended unanswered with their turn, until they are told. */
  const expiraram = new Set<ThreadId>();
  /** The newest message of the person to each chat, and the chats that have not read one. */
  const saidAt = new Map<ThreadId, number>();
  const porLer = new Set<ThreadId>();
  /** When each chat with marks on screen drew them. */
  const drawnAt = new Map<ThreadId, number>();
  // The server is the desktop app's child, and the app's windows belong to that parent.
  const appPids = new Set<number>(desktop.available ? [process.pid, process.ppid] : [process.pid]);
  // Once a session existed, the driver may be running and the desktop has written the file.
  let used = false;

  const readFile = fs.readFileString(ownerFile).pipe(
    Effect.flatMap(decodeOwner),
    Effect.catchTags({
      PlatformError: (error) =>
        // Missing is only normal before anything ever drove the computer.
        error.reason._tag === "NotFound" && !used ? Effect.succeed(SEM_ORDENS) : Effect.fail(error),
    }),
  );
  // Read once more if it was caught half written; a file that stays unreadable means stopped.
  const readOwner = readFile.pipe(
    Effect.catchCause(() => Effect.sleep("20 millis").pipe(Effect.andThen(readFile))),
    Effect.catchCause((cause) =>
      Effect.logWarning("cannot read what the owner asked of computer control", { cause }).pipe(
        Effect.as({ ...SEM_ORDENS, stopped: true }),
      ),
    ),
  );

  const suspended = Option.match(permissoes, {
    onNone: () => Effect.succeed(false),
    onSome: (service) =>
      service.suspensoEm.pipe(
        Effect.map((at) => at !== null),
        Effect.orElseSucceed(() => true),
      ),
  });

  const allowed = Effect.fnUntraced(function* (since: number | undefined) {
    if (yield* suspended) return yield* failure(SUSPENSO);
    const owner = yield* readOwner;
    if (owner.stopped || (since !== undefined && owner.stops !== since)) {
      return yield* failure(PARADO);
    }
    return owner;
  });

  const gate = Effect.fn("JocaControlo.gate")(function* (since: number) {
    let waited = 0;
    for (; (yield* allowed(since)).paused; waited += ESPERA) {
      if (waited >= ESPERA_MAXIMA) return yield* failure(EM_USO);
      yield* Effect.sleep(ESPERA);
    }
    return waited > 0;
  });

  const push = (
    list: Iterable<JocaControlSession>,
    extra: Pick<
      JocaControlDesktopPedido,
      "halt" | "ended" | "clear" | "mouse" | "draw" | "arrange" | "arranged"
    > = {},
  ) =>
    desktop.control({ ownerFile, sessions: [...list], ...extra }).pipe(
      Effect.tap((answer) =>
        Effect.sync(() => {
          for (const pid of answer.pids ?? []) appPids.add(pid);
        }),
      ),
    );
  const mouse = (step: JocaControlMouseStep["step"], threadId: ThreadId, windowId?: number) =>
    lock.withPermits(1)(
      Effect.suspend(() =>
        push(sessions.values(), {
          mouse: { step, threadId, ...(windowId === undefined ? {} : { windowId }) },
        }),
      ),
    );
  const takeMouse = Effect.fn("JocaControlo.takeMouse")(function* (
    threadId: ThreadId,
    windowId: number,
  ) {
    // The owner just clicked «yes»: wait for the mouse to be still.
    for (let attempt = 0; attempt < 30; attempt++) {
      const answer = yield* mouse("take", threadId, windowId);
      if (answer.ready) return;
      if (answer.reason !== "busy") return yield* failure(semDesktop(answer));
      yield* Effect.sleep("300 millis");
    }
    return yield* failure("The user kept using the mouse. Ask again later.");
  });
  const mouseGate = Effect.fn("JocaControlo.mouseGate")(function* (
    threadId: ThreadId,
    windowId: number,
  ) {
    const loan = (yield* readOwner).mouse;
    const now = yield* Clock.currentTimeMillis;
    if (loan?.threadId !== threadId || loan.windowId !== windowId || now >= loan.until) {
      return yield* failure(semDesktop({ ready: false, reason: "mouse" }));
    }
  });
  const withMouse = Effect.fnUntraced(function* <A, E, R>(
    threadId: ThreadId,
    action: Effect.Effect<A, E, R>,
  ) {
    const answer = yield* mouse("act", threadId);
    if (!answer.ready) return yield* failure(semDesktop(answer));
    return yield* action.pipe(Effect.ensuring(mouse("rest", threadId)));
  });
  const modeOf = (session: JocaControlSession) =>
    readOwner.pipe(Effect.map((owner) => jocaControlMode(owner, session)));

  const close = (threadId: ThreadId) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        porLer.delete(threadId);
        return sessions.delete(threadId)
          ? push(sessions.values()).pipe(Effect.asVoid)
          : Effect.void;
      }),
    );
  // A turn that ends lets go of the computer and of what the owner picked for that chat.
  const turnEnded = (threadId: ThreadId) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (!drove.delete(threadId)) return;
        const session = sessions.get(threadId);
        // Read before the desktop forgets what the owner picked.
        if (session !== undefined && jocaControlAsksTogether(yield* readOwner, session)) {
          expiraram.add(threadId);
        }
        sessions.delete(threadId);
        porLer.delete(threadId);
        yield* push(sessions.values(), { ended: [threadId] });
      }),
    );

  const turns = yield* activity.changes;
  yield* Stream.fromSubscription(turns).pipe(
    Stream.runForEach((change) => (change.active ? Effect.void : turnEnded(change.threadId))),
    Effect.forkScoped,
  );
  // «Travar tudo» from any device also cuts the action already running.
  if (Option.isSome(assistentes)) {
    yield* assistentes.value.mudancas.pipe(
      Stream.map((snapshot) => snapshot.suspendedAt !== null),
      Stream.changes,
      Stream.runForEach((frozen) =>
        frozen && used
          ? lock.withPermits(1)(Effect.suspend(() => push(sessions.values(), { halt: true })))
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("computer control cannot watch Stop everything", { cause }),
      ),
      Effect.forkScoped,
    );
  }
  // Whatever a server that died left on screen goes away, and the order file gets written.
  if (desktop.available) {
    yield* lock
      .withPermits(1)(Effect.suspend(() => push(sessions.values())))
      .pipe(Effect.forkScoped);
  }

  return JocaControlo.of({
    start: allowed(undefined).pipe(Effect.map((owner) => owner.stops)),
    gate,
    personSaid: Effect.fn("JocaControlo.personSaid")((threadId: ThreadId, sentAt: number) =>
      Effect.sync(() => {
        // The same message is updated more than once; only a newer one is news.
        if (sentAt <= (saidAt.get(threadId) ?? 0)) return;
        saidAt.set(threadId, sentAt);
        if (sessions.has(threadId)) porLer.add(threadId);
      }),
    ),
    unread: Effect.fn("JocaControlo.unread")((threadId: ThreadId) =>
      Effect.suspend(() => (porLer.has(threadId) ? failure(DISSE_MAIS) : Effect.void)),
    ),
    answered: Effect.fn("JocaControlo.answered")((threadId: ThreadId) =>
      Effect.sync(() => void porLer.delete(threadId)),
    ),
    open: Effect.fn("JocaControlo.open")(function* (threadId, name, mode) {
      const current = sessions.get(threadId);
      const owner = yield* readOwner;
      if (current !== undefined && mode === undefined) return jocaControlMode(owner, current);
      const asked = mode === undefined ? null : { mode, clicks: owner.clicks?.[threadId] ?? 0 };
      const session: JocaControlSession =
        current !== undefined
          ? { ...current, asked }
          : {
              sessionId: yield* random.uuidV4().pipe(Effect.orDie),
              threadId,
              name,
              asked,
              target: null,
            };
      const answer = yield* push(new Map(sessions).set(threadId, session).values());
      if (!answer.ready) return yield* failure(semDesktop(answer));
      used = true;
      sessions.set(threadId, session);
      drove.add(threadId);
      return yield* modeOf(session);
    }, lock.withPermits(1)),
    update: Effect.fn("JocaControlo.update")(function* (threadId, patch) {
      const current = sessions.get(threadId);
      if (current === undefined) return undefined;
      const next = { ...current, ...patch };
      sessions.set(threadId, next);
      const answer = yield* push(sessions.values());
      if (!answer.ready) return yield* failure(semDesktop(answer));
      return yield* modeOf(next);
    }, lock.withPermits(1)),
    close,
    askExpired: Effect.fn("JocaControlo.askExpired")((threadId: ThreadId) =>
      Effect.sync(() => expiraram.delete(threadId)),
    ),
    appPids: Effect.succeed(appPids),
    takeMouse,
    mouseGate,
    withMouse,
    releaseMouse: Effect.fnUntraced(function* (threadId) {
      yield* mouse("release", threadId);
    }),
    posicoes: criarPosicoes(),
    draw: Effect.fn("JocaControlo.draw")(function* (threadId, draw) {
      if (!sessions.has(threadId)) return;
      if (draw.marks !== undefined) drawnAt.set(threadId, yield* Clock.currentTimeMillis);
      yield* push(sessions.values(), { draw: { threadId, ...draw } });
    }, lock.withPermits(1)),
    clearDrawings: Effect.fn("JocaControlo.clearDrawings")(function* (threadId, sentAt) {
      const at = drawnAt.get(threadId);
      if (at === undefined || (sentAt !== undefined && sentAt < at)) return;
      drawnAt.delete(threadId);
      yield* push(sessions.values(), { clear: [threadId] });
    }, lock.withPermits(1)),
    monitors: Effect.suspend(() => push(sessions.values())).pipe(
      Effect.flatMap((answer) =>
        answer.ready
          ? Effect.succeed(answer.monitors ?? [])
          : Effect.fail(failure(semDesktop(answer))),
      ),
      lock.withPermits(1),
    ),
    arrange: Effect.fn("JocaControlo.arrange")(function* (threadId, windowId, pid) {
      const answer = yield* push(sessions.values(), { arrange: { threadId, windowId, pid } });
      if (!answer.ready) return yield* failure(semDesktop(answer));
    }, lock.withPermits(1)),
    arranged: Effect.fn("JocaControlo.arranged")(function* (threadId, windowId) {
      yield* push(sessions.values(), { arranged: { threadId, windowId } });
    }, lock.withPermits(1)),
  });
});

export const layerWithoutDependencies = Layer.effect(JocaControlo, make);

export const layer = layerWithoutDependencies.pipe(
  // The same instances the browser and the turns use, by layer memoization.
  Layer.provide(Layer.merge(DesktopBrowserChannel.layer, PreviewAgentActivity.layer)),
);
