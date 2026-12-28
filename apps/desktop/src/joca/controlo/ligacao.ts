// oxlint-disable effecttsgo/global-timers, effecttsgo/global-date -- O «Parar» corre na própria tecla, sem esperar por fibra nenhuma.
// O controlo ligado ao Electron: o atalho, a janela pequena, o ficheiro das ordens do dono e o
// Cua Driver. O servidor fala por aqui através do canal privado do browser (`DesktopBrowserHost`).
import {
  JOCA_CONTROL_DEFAULT_STOP_SHORTCUT,
  JOCA_CONTROL_OWNER_FILE,
  type KeybindingShortcut,
} from "@t3tools/contracts";
import { defaultDriverPath } from "@t3tools/shared/jocaCuaDriver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Electron from "electron";
import { getLocale } from "gt-i18n";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../../app/DesktopObservability.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import * as DesktopClientSettings from "../../settings/DesktopClientSettings.ts";
import { ouvirAtalho, pedirAtalho } from "../atalhos/atalhos.ts";
import { ouvirJanela, sincronizarJanela, subirJanela } from "../janela/janela.ts";
import { type Arrumador, carregarArrumadorDoWindows } from "./arrumar.ts";
import { criarCamada } from "./camada.ts";
import { channels } from "./canais.ts";
import { criarControlo } from "./controlo.ts";
import { gravarOrdens, lerOrdens } from "./ficheiro.ts";
import { matarDriver } from "./matarDriver.ts";
import { deixarPassarCliques } from "./passagem.ts";
import { definirControlo } from "./ponte.ts";
import { carregarLeituraDoWindows, criarSonda, type LeituraDoEcra } from "./sonda.ts";

const { logInfo, logWarning } = makeComponentLogger("joca-controlo");

const rotuloDe = ({ ctrlKey, metaKey, altKey, shiftKey, modKey, key }: KeybindingShortcut) =>
  [
    ctrlKey || modKey ? "Ctrl" : null,
    metaKey ? "Win" : null,
    altKey ? "Alt" : null,
    shiftKey ? "Shift" : null,
    key === "escape" ? "Esc" : key.toUpperCase(),
  ]
    .filter(Boolean)
    .join("+");

export const startControlo = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const context = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(context);
  const runFork = Effect.runForkWith(context);
  const driver = defaultDriverPath(
    environment.platform,
    process.env,
    environment.homeDirectory,
    environment.path.join,
  );
  let sonda: ((janelas: ReadonlyArray<number>) => boolean) | undefined;
  let leitura: LeituraDoEcra | undefined;
  if (environment.platform === "win32") {
    yield* Effect.promise(carregarLeituraDoWindows).pipe(
      Effect.map((lida) => {
        leitura = lida;
        sonda = criarSonda(lida);
      }),
      Effect.catchCause((cause) =>
        logWarning("cannot tell when the owner uses a window; only Stop works", { cause }),
      ),
    );
  }
  // Arrumar janelas só onde se sabe quando a pessoa mexe numa e se consegue repor.
  let arrumador: Arrumador | undefined;
  if (leitura !== undefined) {
    yield* Effect.promise(carregarArrumadorDoWindows).pipe(
      Effect.map((carregado) => {
        const semFalhar =
          <A, R>(fn: (valor: A) => R, senao: R) =>
          (valor: A): R => {
            try {
              return fn(valor);
            } catch {
              return senao;
            }
          };
        arrumador = {
          guardar: semFalhar(carregado.guardar, null),
          soltar: semFalhar(carregado.soltar, undefined),
          // Sem resposta, a janela conta como estando lá: repor volta a perguntar.
          existe: semFalhar(carregado.existe, true),
          repor: semFalhar(carregado.repor, undefined),
        };
      }),
      Effect.catchCause((cause) =>
        logWarning("cannot put windows back, so agents do not arrange them", { cause }),
      ),
    );
  }

  const camada = criarCamada(environment.platform, subirJanela, {
    falhou: (cause) => void runFork(logWarning("could not draw on the screen", { cause })),
  });

  // Um aviso por falha, não um por cada nova tentativa.
  let avisado = false;
  const criado = criarControlo(
    {
      registarParar: () =>
        runPromise(
          clientSettings.get.pipe(
            Effect.map(Option.flatMapNullishOr((settings) => settings.jocaControlStopShortcut)),
            Effect.orElseSucceed(() => Option.none<KeybindingShortcut>()),
            Effect.map((escolhido) => {
              const atalho = Option.getOrElse(escolhido, () => JOCA_CONTROL_DEFAULT_STOP_SHORTCUT);
              const { registered } = pedirAtalho("joca.control.stop", atalho);
              return { registado: registered, rotulo: rotuloDe(atalho) };
            }),
          ),
        ),
      largarParar: () => void pedirAtalho("joca.control.stop", null),
      ler: lerOrdens,
      escrever: (ficheiro, dono) => {
        try {
          gravarOrdens(ficheiro, dono);
        } catch (cause) {
          if (!avisado) {
            runFork(
              logWarning("could not write what the owner asked of computer control", { cause }),
            );
          }
          avisado = true;
          throw cause;
        }
        avisado = false;
      },
      pids: () => [process.pid, ...Electron.app.getAppMetrics().map(({ pid }) => pid)],
      matarDriver: () => matarDriver(environment.platform, driver),
      mostrar: (sessao) => void sincronizarJanela(sessao, "principal"),
      riscar: camada.mostrar,
      lugarDaJanela: (janela) => {
        try {
          return leitura?.lugarDaJanela(janela);
        } catch {
          return undefined;
        }
      },
      arrumador,
      monitores: () => {
        const principal = Electron.screen.getPrimaryDisplay().id;
        return Electron.screen.getAllDisplays().map((monitor) => ({
          ...Electron.screen.dipToScreenRect(null, monitor.workArea),
          scale: monitor.scaleFactor,
          primary: monitor.id === principal,
        }));
      },
      falar: (threadId) =>
        void runFork(
          Effect.map(electronWindow.main, (main) => {
            if (Option.isSome(main)) main.value.webContents.send(channels.talk, threadId);
          }),
        ),
      passarCliques: deixarPassarCliques,
      donoNaJanela: (janelas) => {
        try {
          return sonda?.(janelas) ?? false;
        } catch {
          return false;
        }
      },
      repetir: (fn, ms) => {
        const relogio = setInterval(fn, ms);
        return () => clearInterval(relogio);
      },
      agora: () => performance.now(),
      hora: () => Date.now(),
      ultimoToque: () => {
        try {
          return leitura?.ultimoToque();
        } catch {
          return undefined;
        }
      },
      portugues: () => getLocale().startsWith("pt"),
    },
    environment.path.join(environment.stateDir, JOCA_CONTROL_OWNER_FILE),
  );
  definirControlo(criado);

  const soltarAtalho = ouvirAtalho("joca.control.stop", ({ phase }) => {
    if (phase === "down") criado.parar();
  });
  const soltarJanela = ouvirJanela((estado) => {
    if (estado.owner === "controlo" && estado.action !== undefined) {
      // Um botão que «não faz nada» distingue-se assim de um clique que nunca chegou.
      runFork(logInfo("small window button pressed", { action: estado.action }));
      criado.carregar(estado.sessionId, estado.action);
    }
  });
  criado.arrancar();
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      soltarAtalho();
      soltarJanela();
      criado.fechar();
      camada.destruir();
      definirControlo(undefined);
    }),
  );
});
