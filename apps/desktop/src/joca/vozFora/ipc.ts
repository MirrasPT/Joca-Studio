import {
  JocaVoiceDelivered,
  JocaVoiceDelivery,
  JocaVoiceFocus,
  JocaVoicePicture,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { clipboard } from "electron";
import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as ElectronPowerMonitor from "../../electron/ElectronPowerMonitor.ts";
import * as DesktopIpc from "../../ipc/DesktopIpc.ts";
import { holdBackgroundThrottlingOff } from "../../window/backgroundThrottling.ts";
import { lerAtalhos, ouvirAtalho } from "../atalhos/atalhos.ts";
import { teclasVirtuais } from "../atalhos/teclas.ts";
import { seguirPagina } from "../pagina.ts";
import { launchEditor, type Editor } from "./auxiliar.ts";
import { channels } from "./canais.ts";

const uuid = Schema.String.check(Schema.isUUID());
const COMMAND = "joca.voice.global";
/** A press whose page never asked for its box, such as one from a page that reloaded. */
const PRESS_KEPT_MS = 60_000;
const encode = (value: string) => Buffer.from(value, "utf8").toString("base64");
const excludedApps = [
  "1password",
  "bitwarden",
  "keepass",
  "keepassxc",
  "credentialuibroker",
  "consent",
  "joca studio",
  "electron",
];
interface Target {
  editor: Editor | null;
  identity: string;
  session: JocaVoiceFocus;
  expires: number;
}

export const installIpc = Effect.gen(function* () {
  const { platform, path, isPackaged, resourcesPath, rootDir, processArch } =
    yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const executable = path.join(
    ...(isPackaged
      ? [resourcesPath, "joca-editor"]
      : [rootDir, "apps/desktop/build/joca-editor", processArch]),
    platform === "win32" ? "joca-editor.exe" : "joca-editor",
  );
  const present =
    (platform === "win32" || platform === "darwin") &&
    (yield* fileSystem.exists(executable).pipe(Effect.orElseSucceed(() => false)));
  const ipc = yield* DesktopIpc.DesktopIpc;
  const windows = yield* ElectronWindow.ElectronWindow;
  const power = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const targets = new Map<string, Target>();
  // By press, so a second one never takes the box of the first while it is still being found.
  const presses = new Map<string, { target: Promise<Target>; round: number; at: number }>();
  /** Goes up each time the person leaves the computer: boxes found before are only copied to. */
  let round = 0;
  let locked = false;
  let asleep = false;
  let returned: Array<() => void> = [];
  let unthrottled: Electron.WebContents | null = null;
  let editor: Editor | null = null;
  let starting = false;
  let failed = false;
  let stopped = false;
  const warm = () => {
    if (starting || stopped || editor?.alive() || !present) return;
    starting = true;
    void launchEditor(executable)
      .catch(() => null)
      .then((result) => {
        starting = false;
        if (stopped) result?.close();
        else editor = result;
        failed = result === null;
      });
  };
  const withPage = (use: (contents: Electron.WebContents) => void) =>
    runFork(
      Effect.map(windows.main, (main) => {
        if (Option.isSome(main) && !main.value.isDestroyed()) use(main.value.webContents);
      }),
    );
  // Hidden for five minutes, a page only looks at its timers once a minute, and the text would wait.
  const attend = () => {
    const busy = targets.size + presses.size > 0;
    if (busy && !unthrottled)
      withPage((contents) => {
        if (unthrottled) return;
        unthrottled = contents;
        holdBackgroundThrottlingOff(contents, "dictation", true);
      });
    else if (!busy && unthrottled) {
      if (!unthrottled.isDestroyed()) holdBackgroundThrottlingOff(unthrottled, "dictation", false);
      unthrottled = null;
    }
  };
  const forget = ({ editor: from, identity }: Target) => {
    if (identity !== "-") void from?.request("forget " + identity);
  };
  const drop = (press: string) => {
    void presses.get(press)?.target.then(forget);
    presses.delete(press);
  };
  const follow = seguirPagina(() => {
    for (const id of presses.keys()) drop(id);
    for (const target of targets.values()) forget(target);
    targets.clear();
    attend();
  });
  // Whoever unlocks the screen may be in another place: what was said is kept and only copied.
  const away = () => {
    round += 1;
    for (const target of targets.values()) {
      forget(target);
      target.identity = "-";
    }
    withPage((contents) => contents.send(channels.stopped));
  };
  const back = () => {
    if (locked || asleep) return;
    for (const resume of returned.splice(0)) resume();
  };
  const someoneHere = () =>
    locked || asleep ? new Promise<void>((resolve) => returned.push(resolve)) : undefined;
  warm();
  const off = ouvirAtalho(COMMAND, ({ sessionId, phase }) => {
    if (phase !== "down") return;
    // Someone is at the keyboard, even if the system never said that it woke up.
    asleep = locked = false;
    back();
    warm();
    const active = editor?.alive() ? editor : null;
    const token = SecureRandom.uuidV4Unsafe();
    // The shortcut itself is not the person writing somewhere else.
    const shortcut = lerAtalhos().find(({ command }) => command === COMMAND)?.active;
    const [[key = 0] = [], ...modifiers] = (shortcut && teclasVirtuais(shortcut)) ?? [];
    const ask = platform === "win32" ? `focus ${key} ${modifiers.length ? 1 : 0}` : "focus";
    const target = (active?.request(ask) ?? Promise.resolve("")).then((line) => {
      const [name = "", identity = "-", safe] = line.split(" ");
      const app = Buffer.from(name, "base64").toString("utf8").slice(0, 100);
      return {
        editor: active,
        identity,
        session: { focusToken: token, app, pictures: safe === "1" },
        expires: performance.now() + 30 * 60_000,
      };
    });
    const at = performance.now();
    for (const [id, press] of presses) if (at - press.at > PRESS_KEPT_MS) drop(id);
    presses.set(sessionId, { target, round, at });
    withPage(follow);
    attend();
  });
  yield* power.onSimpleEvent("suspend", () => {
    asleep = true;
    away();
  });
  yield* power.onSimpleEvent("lock-screen", () => {
    locked = true;
    away();
  });
  yield* power.onSimpleEvent("resume", () => {
    asleep = false;
    back();
  });
  yield* power.onSimpleEvent("unlock-screen", () => {
    asleep = locked = false;
    back();
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      stopped = true;
      off();
      editor?.close();
      targets.clear();
    }),
  );

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.focus,
      payload: uuid,
      result: Schema.NullOr(JocaVoiceFocus),
      handler: (id) =>
        Effect.promise(async () => {
          const press = presses.get(id);
          if (!press) return null;
          const target = await press.target;
          if (presses.get(id) !== press) return null;
          presses.delete(id);
          if (press.round !== round) {
            forget(target);
            target.identity = "-";
          }
          targets.set(target.session.focusToken, target);
          return target.session;
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.picture,
      payload: JocaVoicePicture,
      result: Schema.String,
      handler: ({ focusToken, excluded }) =>
        Effect.promise(async () => {
          const target = targets.get(focusToken);
          if (
            !target?.session.pictures ||
            target.expires < performance.now() ||
            !target.editor?.available()
          )
            return "";
          const names = [...excludedApps, ...excluded.map((x) => x.trim().replace(/\.exe$/i, ""))];
          const data = await target.editor.request("picture " + encode(names.join("\n")));
          return targets.has(focusToken) ? data : "";
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.release,
      payload: uuid,
      result: Schema.Void,
      handler: (token) =>
        Effect.sync(() => {
          // A press that only stopped a dictation gives back its own id: no box was asked for.
          drop(token);
          const target = targets.get(token);
          targets.delete(token);
          if (target) forget(target);
          attend();
        }),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.pastes,
      payload: Schema.Void,
      result: Schema.Boolean,
      handler: () => Effect.sync(() => present && !failed),
    }),
  );
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: channels.deliver,
      payload: JocaVoiceDelivery,
      result: JocaVoiceDelivered,
      handler: ({ focusToken, text }) =>
        Effect.promise(async (): Promise<JocaVoiceDelivered> => {
          if (!text.trim() || text.includes("\0")) return "blocked";
          const target = targets.get(focusToken);
          const answer =
            target?.editor && target.identity !== "-" && target.expires > performance.now()
              ? await target.editor.insert(target.identity, encode(text), target.expires)
              : "";
          if (answer === "pasted" || answer === "unrestored") return answer;
          // On a locked screen nobody is there to paste it, and somebody else may be.
          await someoneHere();
          try {
            await clipboard.writeText(text);
            return (await clipboard.readText()).replace(/\r\n/g, "\n") ===
              text.replace(/\r\n/g, "\n")
              ? answer === "unsure"
                ? "unsure"
                : "copied"
              : "blocked";
          } catch {
            return "blocked";
          }
        }),
    }),
  );
});
