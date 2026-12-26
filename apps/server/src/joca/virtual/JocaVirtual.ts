// Joca Studio — the assistants' computer: one per machine, one screen per assistant.
import {
  type AssistantId,
  type JocaVirtualAction,
  JocaVirtualError,
  type JocaVirtualScreen,
  JocaVirtualShare,
  type JocaVirtualCommand,
  type JocaVirtualStatus,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Names the computer and versions its setup.
import * as NodeCrypto from "node:crypto";
import * as NodeOS from "node:os";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { rawAsset } from "../../rawAsset.ts";
import { redigir } from "../cofre/navegador/redigir.ts";
import { JOCA_SEGREDOS_TTL_MS } from "../cofre/tipos.ts";
import { forgetFolder } from "./forget.ts";
import { failed, make as makeHost, tail } from "./host.ts";
import { nameShares, shareable, type ShareRules } from "./shares.ts";
import { connect, type Supervisor } from "./supervisor.ts";
import { keepUpdated } from "./update.ts";

/** Below this much free memory no further screen opens: one takes up to 1.5 GB. */
const MINIMUM_FREE_BYTES = 4.5 * 1024 ** 3;
/** With nobody acting on a screen for this long, the computer turns itself off. */
const IDLE_MS = 15 * 60_000;
/** Longer while the person holds one: they may be reading, or waiting for a code. */
const HELD_IDLE_MS = 60 * 60_000;
/** How long an assistant's call waits for the person before it says so. */
const HOLD_WAIT = "45 seconds";
/** Why an action asked before the person used the screen is not done. */
export const USED_BY_THE_PERSON =
  "The user used your screen and gave it back, so nothing was done: look again before acting.";

// Unix line endings whatever the checkout used: these run on Linux.
const unix = (text: string) => text.replaceAll("\r\n", "\n");
const PREPARE = unix(rawAsset("joca/virtual/prepare.raw.sh"));
const SCRIPTS = {
  "prepare.sh": PREPARE,
  "update.sh": unix(rawAsset("joca/virtual/update.raw.sh")),
  "supervisor.py": unix(rawAsset("joca/virtual/supervisor.raw.py")),
  "session.py": unix(rawAsset("joca/virtual/session.raw.py")),
  "egress.py": unix(rawAsset("joca/virtual/egress.raw.py")),
  "page.py": unix(rawAsset("joca/virtual/page.raw.py")),
};
const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

const SharesFile = Schema.fromJsonString(Schema.Array(JocaVirtualShare));
const Picture = Schema.Struct({
  jpeg: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
  title: Schema.String,
});
const decodePicture = Schema.decodeUnknownEffect(Picture);
const decodeUsage = Schema.decodeUnknownEffect(Schema.Struct({ memoryBytes: Schema.Number }));
const encodeShares = Schema.encodeEffect(SharesFile);
const decodeShares = Schema.decodeEffect(SharesFile);
const isVirtualError = Schema.is(JocaVirtualError);
const busy = () => new JocaVirtualError({ reason: "busy" });
const noScreen = () => new JocaVirtualError({ reason: "noScreen" });

/** Only this server sends these: a linked machine cannot, its commands are the public ones. */
export type SignInCommand =
  | { readonly op: "signin-page" }
  | {
      readonly op: "signin";
      readonly origin: string;
      readonly document: string;
      readonly username: string;
      readonly password: string;
      /** How the screen looks for the password on a page, as the app's browser does. */
      readonly search: string;
    };

/** What leaves a screen for an agent or a linked machine, without what the vault typed anywhere. */
const hidden = (result: unknown, now: number): unknown => {
  if (typeof result !== "object" || result === null) return redigir(result, now);
  // A picture is bytes, not text: the screen keeps it off altogether while it could show one.
  const { jpeg, ...said } = result as { readonly jpeg?: unknown };
  return { ...redigir(said, now), ...(jpeg === undefined ? {} : { jpeg }) };
};

export class JocaVirtual extends Context.Service<
  JocaVirtual,
  {
    readonly status: Effect.Effect<JocaVirtualStatus>;
    /** `setup` returns at once; its progress shows in the status. */
    readonly computer: (
      action: "setup" | "start" | "stop" | "remove",
    ) => Effect.Effect<JocaVirtualStatus, JocaVirtualError>;
    /** Replaces the shared folders. Open screens close, to be opened with the new ones. */
    readonly setShares: (
      shares: ReadonlyArray<{ readonly path: string; readonly writable: boolean }>,
    ) => Effect.Effect<JocaVirtualStatus, JocaVirtualError>;
    /** Opening starts the computer when it is stopped. */
    readonly session: (
      assistantId: AssistantId,
      action: "open" | "take" | "release" | "close",
    ) => Effect.Effect<JocaVirtualStatus, JocaVirtualError>;
    readonly screenshot: (
      assistantId: AssistantId,
    ) => Effect.Effect<JocaVirtualScreen, JocaVirtualError>;
    /** The person's own mouse and keyboard: only on a screen they hold. */
    readonly act: (
      assistantId: AssistantId,
      action: JocaVirtualAction,
    ) => Effect.Effect<void, JocaVirtualError>;
    /**
     * One command of the assistant itself, on its own screen, opened if need be. Waits while the
     * person holds it. After they give it back, nothing is done until the assistant looks again;
     * `handedBack` tells that look so.
     */
    readonly drive: (
      assistantId: AssistantId,
      command: JocaVirtualCommand | SignInCommand,
    ) => Effect.Effect<
      { readonly result: unknown; readonly handedBack: boolean },
      JocaVirtualError
    >;
  }
>()("t3/joca/virtual/JocaVirtual") {}

const make = Effect.fn("JocaVirtual.make")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const platform = yield* HostProcess.Platform;
  const arch = yield* HostProcess.Architecture;
  const scope = yield* Effect.scope;
  const directory = path.join(config.stateDir, "joca-virtual");
  const host = yield* makeHost({
    platform,
    arch,
    directory,
    // Two installations of the app on one machine never share a computer.
    name: `assistants-computer-${sha256(config.stateDir).slice(0, 8)}`,
  });
  const marker = path.join(directory, "installed");
  const sharesFile = path.join(directory, "shares.json");
  const rules: ShareRules = {
    platform,
    home: NodeOS.homedir(),
    appFolders: [config.baseDir, config.stateDir],
  };
  // One lifecycle step at a time, opening screens included: each sees the memory the last one took.
  const lifecycle = yield* Semaphore.make(1);
  const screens = new Set<AssistantId>();
  /** Screens the person holds; each resolves when they give it back. */
  const held = new Map<AssistantId, Deferred.Deferred<void>>();
  /** Screens the person used and the assistant has not looked at since. */
  const handedBack = new Set<AssistantId>();
  /** What the vault typed on each screen, for one that restarts. In memory only. */
  const typed = new Map<
    AssistantId,
    ReadonlyArray<Extract<SignInCommand, { readonly op: "signin" }> & { readonly until: number }>
  >();
  const stillHidden = (screen: AssistantId, now: number) =>
    (typed.get(screen) ?? []).filter((one) => one.until > now);
  // A command and a hand-over never overlap on one screen.
  const turns = new Map<AssistantId, Semaphore.Semaphore>();
  const turn = (screen: AssistantId) => {
    const found = turns.get(screen) ?? Semaphore.makeUnsafe(1);
    turns.set(screen, found);
    return found;
  };
  let usedAt = 0;
  const used = Clock.currentTimeMillis.pipe(Effect.map((now) => (usedAt = now)));
  let disk: { readonly bytes: number | null; readonly at: number } | null = null;
  let supervisor: Supervisor | null = null;
  let generation = 0;
  let installing: JocaVirtualStatus["progress"] = null;
  let failure: string | null = null;
  let checked = false;

  const missing = Effect.suspend(() =>
    checked
      ? Effect.succeed(null)
      : host.missing.pipe(Effect.tap((lack) => Effect.sync(() => (checked = lack === null)))),
  );
  const readMarker = fs.readFileString(marker).pipe(Effect.orElseSucceed(() => null));
  const installed = readMarker.pipe(
    Effect.flatMap((version) => (version === null ? Effect.succeed(false) : host.exists)),
  );
  const readShares = fs.readFileString(sharesFile).pipe(
    Effect.flatMap(decodeShares),
    Effect.orElseSucceed((): ReadonlyArray<JocaVirtualShare> => []),
  );

  const giveBack = (screen: AssistantId) => {
    const hold = held.get(screen);
    held.delete(screen);
    if (hold) Deferred.doneUnsafe(hold, Effect.void);
  };
  const forgetScreen = (screen: AssistantId) => {
    screens.delete(screen);
    handedBack.delete(screen);
    giveBack(screen);
  };
  const forgetScreens = () => {
    for (const screen of [...screens, ...held.keys()]) forgetScreen(screen);
  };

  // Measuring a folder takes a moment, and the page asks every couple of seconds.
  const diskBytes = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (!disk || now - disk.at > 60_000) disk = { bytes: yield* host.diskBytes, at: now };
    return disk.bytes;
  });
  const memoryBytes = Effect.suspend(() =>
    supervisor
      ? supervisor.request({ op: "usage" }, "10 seconds").pipe(
          Effect.flatMap(decodeUsage),
          Effect.map((usage) => usage.memoryBytes),
          Effect.orElseSucceed(() => null),
        )
      : Effect.succeed(null),
  );

  const status = Effect.gen(function* () {
    const lack = yield* missing;
    const present = lack === null && !installing && (yield* installed);
    return {
      state: installing
        ? "installing"
        : lack
          ? "unavailable"
          : !present
            ? "absent"
            : supervisor
              ? "running"
              : "stopped",
      missing: lack,
      downloadBytes: host.downloadBytes,
      installedBytes: host.installedBytes,
      diskBytes: present ? yield* diskBytes : null,
      progress: installing,
      screens: [...screens],
      inControl: [...held.keys()],
      memoryBytes: yield* memoryBytes,
      shares: yield* readShares,
      error: failure,
    } satisfies JocaVirtualStatus;
  });

  const runInside = (
    argv: ReadonlyArray<string>,
    input: Partial<ProcessRunner.ProcessRunInput> = {},
  ) =>
    runner
      .run({
        ...host.inside(argv),
        timeout: "2 minutes",
        outputMode: "truncate",
        env: { WSL_UTF8: "1" },
        ...input,
      })
      .pipe(
        Effect.mapError((error) => failed(error.message)),
        Effect.flatMap((result) =>
          result.code === 0
            ? Effect.void
            : Effect.fail(failed(tail(result.stderr || result.stdout))),
        ),
      );

  const pushScripts = Effect.forEach(
    Object.entries(SCRIPTS),
    ([name, content]) =>
      runInside(["sh", "-c", `mkdir -p /opt/joca && cat > /opt/joca/${name}`], { stdin: content }),
    { discard: true },
  );

  /** Adds the browser and the rest. `apk` numbers what it installs, which gives the percentage. */
  const prepare = Effect.gen(function* () {
    const decoder = new TextDecoder();
    yield* runInside(["sh", "/opt/joca/prepare.sh"], {
      timeout: "30 minutes",
      onStdoutChunk: (chunk) => {
        const found = [...decoder.decode(chunk).matchAll(/\(\s*(\d+)\/(\d+)\)/g)].at(-1);
        if (found && installing) {
          const percent = Math.floor((Number(found[1]) / Number(found[2])) * 100);
          installing = { step: "packages", percent: Math.min(100, percent) };
        }
      },
    });
    yield* fs
      .writeFileString(marker, sha256(PREPARE))
      .pipe(Effect.mapError((error) => failed(error.message)));
  });

  const install = Effect.gen(function* () {
    if (!(yield* host.exists)) yield* host.create;
    yield* host.secure;
    installing = { step: "packages", percent: null };
    yield* pushScripts;
    yield* prepare;
    // So that it starts clean the first time it is used.
    yield* host.halt;
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        failure = error.detail ?? error.message;
      }).pipe(Effect.andThen(Effect.logWarning("Setting up the assistants' computer failed"))),
    ),
    Effect.ensuring(
      Effect.sync(() => {
        installing = null;
      }),
    ),
  );

  const requireInstalled = Effect.gen(function* () {
    if (installing) return yield* busy();
    if (yield* missing) return yield* new JocaVirtualError({ reason: "unavailable" });
    if (!(yield* installed)) return yield* new JocaVirtualError({ reason: "notInstalled" });
  });

  const hostAddresses = () =>
    Object.values(NodeOS.networkInterfaces())
      .flat()
      .flatMap((entry) => (entry && !entry.internal ? [entry.address] : []));

  const start = Effect.gen(function* () {
    if (supervisor) return supervisor;
    yield* requireInstalled;
    yield* host.boot;
    yield* pushScripts;
    // An app update may ask more of the computer than the one that set it up.
    if ((yield* readMarker) !== sha256(PREPARE)) yield* prepare;
    // What it says stays in the status until a later start gets the update in.
    failure = yield* keepUpdated(
      fs,
      path.join(directory, "updated"),
      runInside(["sh", "/opt/joca/update.sh"], { timeout: "30 minutes" }),
    );
    // A folder may have become something else since it was picked.
    const shares = host.shares
      ? (yield* readShares).filter((share) => shareable(share.path, rules) === share.path)
      : [];
    const current = ++generation;
    const next = yield* connect(host.inside(["python3", "-u", "/opt/joca/supervisor.py"], shares), {
      screenClosed: (assistant) => forgetScreen(assistant as AssistantId),
      ended: () => {
        if (current !== generation) return;
        supervisor = null;
        forgetScreens();
      },
    }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
    yield* next
      .request(
        { op: "configure", shares: host.mounts(shares), hostAddresses: hostAddresses() },
        "1 minute",
      )
      .pipe(Effect.tapError(() => next.close));
    supervisor = next;
    return next;
  });

  const closeSupervisor = Effect.suspend(() => {
    const running = supervisor;
    supervisor = null;
    generation++;
    forgetScreens();
    return running ? running.close : Effect.void;
  });
  const stop = closeSupervisor.pipe(Effect.andThen(host.halt));
  yield* Effect.addFinalizer(() => Effect.suspend(() => (supervisor ? stop : Effect.void)));

  const computer = Effect.fn("JocaVirtual.computer")(function* (
    action: "setup" | "start" | "stop" | "remove",
  ) {
    if (action === "setup") {
      if (yield* missing) return yield* new JocaVirtualError({ reason: "unavailable" });
      if (!installing && !(yield* installed)) {
        // Set before the next step can run, so that a second request does not set it up twice.
        installing ??= { step: "create", percent: null };
        failure = null;
        yield* install.pipe(Effect.forkIn(scope));
      }
      return yield* status;
    }
    if (installing) return yield* busy();
    disk = null;
    yield* used;
    if (action === "start") yield* lifecycle.withPermits(1)(start);
    if (action === "stop") yield* lifecycle.withPermits(1)(stop);
    if (action === "remove") {
      yield* lifecycle.withPermits(1)(stop.pipe(Effect.andThen(host.remove)));
      typed.clear();
      failure = null;
    }
    return yield* status;
  });

  const setShares = Effect.fn("JocaVirtual.setShares")(function* (
    wanted: ReadonlyArray<{ readonly path: string; readonly writable: boolean }>,
  ) {
    if (installing) return yield* busy();
    if (!host.shares && wanted.length > 0) {
      return yield* new JocaVirtualError({
        reason: "shareRefused",
        detail: "sharing folders is not supported on this system yet",
      });
    }
    const shares = yield* Effect.try({
      try: () => nameShares(wanted, rules),
      catch: (error) => (isVirtualError(error) ? error : failed("could not read the folder")),
    });
    yield* lifecycle.withPermits(1)(
      Effect.gen(function* () {
        yield* fs.makeDirectory(directory, { recursive: true }).pipe(
          Effect.andThen(encodeShares(shares)),
          Effect.flatMap((text) => fs.writeFileString(sharesFile, text)),
          Effect.mapError((error) => failed(error.message)),
        );
        if (!supervisor) return;
        yield* closeSupervisor;
        yield* start;
      }),
    );
    return yield* status;
  });

  // Linux's own figure for what a new program can take; elsewhere the system's answer is that.
  const availableMemory =
    platform === "linux"
      ? fs.readFileString("/proc/meminfo").pipe(
          Effect.map((text) => Number(/^MemAvailable:\s+(\d+)/m.exec(text)?.[1] ?? 0) * 1024),
          Effect.orElseSucceed(() => NodeOS.freemem()),
        )
      : Effect.sync(() => NodeOS.freemem());

  const session = Effect.fn("JocaVirtual.session")(function* (
    assistantId: AssistantId,
    action: "open" | "take" | "release" | "close",
  ) {
    yield* used;
    if (action === "release") {
      yield* turn(assistantId).withPermits(1)(
        Effect.sync(() => {
          if (held.has(assistantId)) handedBack.add(assistantId);
          giveBack(assistantId);
        }),
      );
      return yield* status;
    }
    yield* lifecycle.withPermits(1)(
      Effect.gen(function* () {
        if (action === "close") {
          if (!supervisor) return;
          yield* supervisor.request({ op: "close", assistant: assistantId }, "1 minute");
          forgetScreen(assistantId);
          return;
        }
        if (screens.has(assistantId)) return;
        yield* requireInstalled;
        if ((yield* availableMemory) < MINIMUM_FREE_BYTES) {
          return yield* new JocaVirtualError({ reason: "lowMemory" });
        }
        const running = yield* start;
        yield* running.request({ op: "open", assistant: assistantId }, "3 minutes");
        // A screen that restarted knows nothing of what was typed there: a page that shows it
        // would be pictured again.
        const seals = stillHidden(assistantId, yield* Clock.currentTimeMillis);
        if (seals.length > 0) {
          yield* running.request(
            {
              op: "screen",
              assistant: assistantId,
              command: {
                op: "reseal",
                search: seals.at(-1)!.search,
                filled: seals.map(({ password, origin }) => ({ password, origin })),
              },
            },
            "90 seconds",
          );
        }
        screens.add(assistantId);
      }),
    );
    if (action === "take") {
      // After whatever the assistant is doing right now, and before anything else it asks.
      yield* turn(assistantId).withPermits(1)(
        Effect.gen(function* () {
          if (!screens.has(assistantId)) return yield* noScreen();
          if (!held.has(assistantId)) held.set(assistantId, yield* Deferred.make<void>());
        }),
      );
    }
    return yield* status;
  });

  const command = (assistantId: AssistantId, message: object) =>
    Effect.suspend(() =>
      supervisor && screens.has(assistantId)
        ? supervisor.request(
            { op: "screen", assistant: assistantId, command: message },
            "90 seconds",
          )
        : Effect.fail(noScreen()),
    );

  const screenshot = Effect.fn("JocaVirtual.screenshot")(function* (assistantId: AssistantId) {
    const picture = yield* command(assistantId, { op: "screenshot" }).pipe(
      Effect.flatMap((result) =>
        decodePicture(result).pipe(Effect.mapError(() => failed("unreadable screenshot"))),
      ),
    );
    return { assistantId, ...picture };
  });

  const act = Effect.fn("JocaVirtual.act")(function* (
    assistantId: AssistantId,
    action: JocaVirtualAction,
  ) {
    yield* used;
    if (!held.has(assistantId)) return yield* new JocaVirtualError({ reason: "notInControl" });
    yield* command(assistantId, action);
  });

  const drive = Effect.fn("JocaVirtual.drive")(function* (
    assistantId: AssistantId,
    message: JocaVirtualCommand | SignInCommand,
  ) {
    if (!screens.has(assistantId)) yield* session(assistantId, "open");
    if (message.op === "signin") {
      // Before it is written: what fails halfway may still have written it.
      const now = yield* Clock.currentTimeMillis;
      typed.set(assistantId, [
        ...stillHidden(assistantId, now),
        { ...message, until: now + JOCA_SEGREDOS_TTL_MS },
      ]);
    }
    const looks = message.op === "look" || message.op === "picture";
    while (true) {
      const done = yield* turn(assistantId).withPermits(1)(
        Effect.suspend(() => {
          if (held.has(assistantId)) return Effect.succeed(null);
          // What was chosen on the page before must not land on the one the person left.
          if (!looks && handedBack.has(assistantId)) {
            return Effect.fail(failed(USED_BY_THE_PERSON));
          }
          return used.pipe(
            Effect.andThen(
              Effect.zipWith(
                command(assistantId, message),
                Clock.currentTimeMillis,
                (result, now) => ({
                  result: hidden(result, now),
                  handedBack: looks && handedBack.delete(assistantId),
                }),
              ),
            ),
            // An error may name what was on the page.
            Effect.catch((error) =>
              Effect.flatMap(Clock.currentTimeMillis, (now) =>
                Effect.fail(error.detail ? failed(redigir(error.detail, now)) : error),
              ),
            ),
          );
        }),
      );
      if (done) return done;
      // Outside the turn, so that the person can act and give the screen back meanwhile.
      const hold = held.get(assistantId);
      if (!hold) continue;
      const given = yield* Deferred.await(hold).pipe(Effect.timeoutOption(HOLD_WAIT));
      if (Option.isNone(given)) {
        return yield* new JocaVirtualError({ reason: "personInControl" });
      }
    }
  });

  /** Erases the screens of deleted assistants, with the sites they are signed in to. */
  const forget = Effect.gen(function* () {
    const folder = forgetFolder(path, config.stateDir);
    const waiting = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
    if (waiting.length === 0 || installing) return;
    const present = !(yield* missing) && (yield* installed);
    const running = supervisor !== null;
    for (const name of waiting) {
      const erased = yield* Effect.gen(function* () {
        if (!present || !/^[A-Za-z0-9_-]{1,100}$/.test(name)) return;
        if (supervisor) {
          yield* supervisor.request({ op: "close", assistant: name }, "1 minute");
          forgetScreen(name as AssistantId);
        }
        typed.delete(name as AssistantId);
        yield* host.boot;
        yield* runInside(["rm", "-rf", "--", `/var/lib/joca/assistants/${name}`]);
      }).pipe(
        Effect.as(true),
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not erase a deleted assistant's screen", cause).pipe(
            Effect.as(false),
          ),
        ),
      );
      // Kept for the next round when it could not be done.
      if (erased) yield* fs.remove(path.join(folder, name)).pipe(Effect.ignore);
    }
    if (present && !running) yield* host.halt;
  });

  const tick = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* lifecycle.withPermits(1)(
      Effect.gen(function* () {
        if (supervisor && !installing && now - usedAt >= (held.size ? HELD_IDLE_MS : IDLE_MS)) {
          yield* stop;
        }
        yield* forget;
      }),
    );
  });
  yield* used;
  yield* Effect.sleep("1 minute").pipe(
    Effect.andThen(tick),
    Effect.catchCause((cause) => Effect.logWarning("The assistants' computer tick failed", cause)),
    Effect.forever,
    Effect.forkIn(scope),
  );

  return JocaVirtual.of({ status, computer, setShares, session, screenshot, act, drive });
});

export const layer = Layer.effect(JocaVirtual, make());
