// O ícone junto ao relógio (Windows, Linux) e na barra de menus (Mac), e o que faz fechar a janela.
// O nome do ficheiro vem de quando só havia Windows; o contrato das ondas refere-o assim.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Electron from "electron";
import { getLocale, msg } from "gt-i18n";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import { m } from "../i18n/messages.ts";
import type { JocaCloseAction } from "@t3tools/contracts";
import { toggleAssistantWindow } from "./assistente/registo.ts";
import { registarIcone } from "./avisos/fecho.ts";

const { logInfo, logWarning } = makeComponentLogger("desktop-tray");

/**
 * `close` lets the window go because something is already ending the app (tray, menu, shortcut,
 * updater, Windows session). Without an icon only the Mac, which keeps the Dock, can hide it:
 * elsewhere the person would have no way back in or out.
 */
export function mainWindowCloseOutcome(input: {
  readonly platform: NodeJS.Platform;
  readonly action: JocaCloseAction;
  readonly icon: boolean;
  readonly quitting: boolean;
  readonly sessionEnding: boolean;
}): "hide" | "quit" | "close" {
  if (input.quitting || input.sessionEnding) return "close";
  if (input.action === "quit") return "quit";
  return input.icon || input.platform === "darwin" ? "hide" : "quit";
}

export interface WindowsTray {
  /** Creates the icon on first use; false when this desktop cannot show it. */
  readonly ensure: () => boolean;
}

const LADO_DO_ICONE = { darwin: 18, linux: 22 } as const;

/** Um Linux sem quem mostre ícones aceita criá-los na mesma e não os mostra a ninguém. */
const linuxMostraIcones = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const resposta = yield* spawner.string(
    ChildProcess.make(
      "gdbus",
      [
        "call",
        "--session",
        "--dest=org.freedesktop.DBus",
        "--object-path=/org/freedesktop/DBus",
        "--method=org.freedesktop.DBus.NameHasOwner",
        "org.kde.StatusNotifierWatcher",
      ],
      { stdin: "ignore", stderr: "ignore", forceKillAfter: "1 second" },
    ),
  );
  return resposta.includes("true");
}).pipe(
  Effect.timeout("3 seconds"),
  Effect.orElseSucceed(() => false),
);

export const make = Effect.fn("joca.windowsTray.make")(function* (handlers: {
  readonly open: () => void;
  readonly stopAll: () => void;
  readonly quit: () => void;
}) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const { ico, png } = yield* assets.iconPaths;
  const icon = Option.getOrUndefined(environment.platform === "win32" ? ico : png);
  const suportado = environment.platform !== "linux" || (yield* linuxMostraIcones);
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  let tray: Electron.Tray | undefined;
  const existe = () => tray !== undefined && !tray.isDestroyed();
  registarIcone(existe);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      tray?.destroy();
      tray = undefined;
    }),
  );

  const menu = () =>
    Electron.Menu.buildFromTemplate([
      {
        label: m(msg({ context: "tray menu item, shows the app window" })`Open`),
        click: handlers.open,
      },
      {
        label: getLocale().startsWith("pt") ? "Janela do assistente" : "Assistant window",
        click: toggleAssistantWindow,
      },
      {
        // Os catálogos do computador são gerados por uma só frente; até lá, as duas línguas aqui.
        label: getLocale().startsWith("pt") ? "Travar tudo" : "Stop everything",
        click: handlers.stopAll,
      },
      { type: "separator" },
      { label: m(msg("Quit")), click: handlers.quit },
    ]);

  const imagem = (caminho: string) => {
    if (environment.platform !== "darwin" && environment.platform !== "linux") return caminho;
    const lado = LADO_DO_ICONE[environment.platform];
    return Electron.nativeImage.createFromPath(caminho).resize({ width: lado, height: lado });
  };

  const ensure = (): boolean => {
    if (!suportado) return false;
    if (existe()) {
      // O Linux só aceita um menu fixo: refaz-se aqui para seguir a língua.
      if (environment.platform === "linux") tray?.setContextMenu(menu());
      return true;
    }
    if (icon === undefined) {
      runFork(logWarning("no app icon for the tray"));
      return false;
    }
    try {
      const created = new Electron.Tray(imagem(icon));
      created.setToolTip(environment.displayName);
      if (environment.platform === "linux") {
        created.setContextMenu(menu());
        created.on("click", handlers.open);
      } else {
        // Built on each open so the labels follow the current UI language.
        const abrirMenu = () => created.popUpContextMenu(menu());
        created.on("click", environment.platform === "darwin" ? abrirMenu : handlers.open);
        created.on("right-click", abrirMenu);
      }
      tray = created;
      runFork(logInfo("tray icon created", { icon }));
      return true;
    } catch (cause) {
      runFork(logWarning("failed to create the tray icon", { cause }));
      return false;
    }
  };

  return { ensure } satisfies WindowsTray;
});
