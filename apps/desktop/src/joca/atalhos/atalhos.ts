// O gestor ligado ao Electron: quem pede do lado da app (página) passa pelo `ipc.ts`; quem vive no
// processo principal, como a paragem do controlo, usa `pedirAtalho` e `ouvirAtalho` e não depende
// da página nem do servidor.
import type {
  JocaShortcutCommand,
  JocaShortcutFired,
  JocaShortcutSetResult,
  JocaShortcutState,
  KeybindingShortcut,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../../app/DesktopObservability.ts";
import * as ElectronPowerMonitor from "../../electron/ElectronPowerMonitor.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { isWaylandSession } from "../../snapShot/snapShot.ts";
import { channels } from "./canais.ts";
import { criarGestor, type GestorDeAtalhos } from "./gestor.ts";
import { criarVigia, type VigiaDaLargada } from "./largada.ts";

const { logWarning } = makeComponentLogger("joca-atalhos");

type Ouvinte = (evento: JocaShortcutFired) => void;

let gestor: GestorDeAtalhos | undefined;
let vigia: VigiaDaLargada | null = null;
let aCarregarVigia: Promise<void> | undefined;
const ouvintes = new Map<JocaShortcutCommand, Set<Ouvinte>>();

export function pedirAtalho(
  command: JocaShortcutCommand,
  shortcut: KeybindingShortcut | null,
): JocaShortcutSetResult {
  return (
    gestor?.pedir(command, shortcut) ?? {
      registered: false,
      reason: "unavailable",
      suggestions: [],
      state: { command, active: null, release: false },
    }
  );
}

export const lerAtalhos = (): ReadonlyArray<JocaShortcutState> => gestor?.ler() ?? [];
export const suspenderAtalhos = (suspenso: boolean): void => gestor?.suspender(suspenso);

/** Quem estiver a segurar uma tecla recebe `cancel`: o que começou com ela pára sem se aproveitar. */
export const cancelarAtalhos = (): void => gestor?.cancelar();

export function ouvirAtalho(command: JocaShortcutCommand, ouvinte: Ouvinte): () => void {
  const lista = ouvintes.get(command) ?? new Set<Ouvinte>();
  ouvintes.set(command, lista.add(ouvinte));
  return () => lista.delete(ouvinte);
}

/** Antes do primeiro atalho que se segura. Uma falha fica no registo e o atalho vale só ao carregar. */
export const prepararLargada = Effect.gen(function* () {
  const { platform } = yield* DesktopEnvironment.DesktopEnvironment;
  aCarregarVigia ??= criarVigia(platform).then((criada) => {
    vigia = criada;
  });
  const pronta = aCarregarVigia;
  yield* Effect.promise(() => pronta).pipe(
    Effect.catchCause((cause) =>
      logWarning("cannot tell when a shortcut is released; only presses count", { cause }),
    ),
  );
});

export const startAtalhos = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const powerMonitor = yield* ElectronPowerMonitor.ElectronPowerMonitor;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  const paraAPagina = Effect.fn("joca.atalhos.paraAPagina")(function* (evento: JocaShortcutFired) {
    const main = yield* electronWindow.main;
    if (Option.isSome(main)) main.value.webContents.send(channels.fired, evento);
    else if (!ouvintes.get(evento.command)?.size) {
      yield* logWarning("a shortcut was pressed with no window to answer it", {
        command: evento.command,
      });
    }
  });

  const criado = criarGestor({
    platform: environment.platform,
    disponivel: !isWaylandSession(environment.platform, process.env),
    registo: Electron.globalShortcut,
    vigia: () => vigia,
    novaSessao: () => SecureRandom.uuidV4Unsafe(),
    aoDisparar: (evento) => {
      for (const ouvinte of ouvintes.get(evento.command) ?? []) ouvinte(evento);
      runFork(paraAPagina(evento));
    },
  });
  gestor = criado;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      criado.largarTudo();
      gestor = undefined;
    }),
  );
  yield* powerMonitor.onSimpleEvent("suspend", criado.cancelar);
  yield* powerMonitor.onSimpleEvent("lock-screen", criado.cancelar);
});
