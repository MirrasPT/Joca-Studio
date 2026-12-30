// A única janela pequena sempre à vista: uma linha por sessão de voz, gravação, live ou controlo.
// Só recebe o teclado enquanto se reescreve uma legenda (`edit`), e fica fora das capturas de ecrã.
// No processo principal usa-se `sincronizarJanela` e `ouvirJanela`; a página passa pelo `ipc.ts`.
import {
  JocaOverlayAction,
  type JocaOverlaySession,
  type JocaOverlayState,
  type JocaOverlaySyncResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../../app/DesktopObservability.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { holdBackgroundThrottlingOff } from "../../window/backgroundThrottling.ts";
import { opcoesDaJanela } from "../assistente/flutuante.ts";
import { AncoraJson, lerAncora } from "../assistente/geometria.ts";
import { cliquesPassam, ouvirPassagem } from "../controlo/passagem.ts";
import { channels } from "./canais.ts";
import { alturaDaLinha, baseDe, type Base, limites } from "./geometria.ts";
import janelaHtml from "./janela.html?raw";
import { criarSessoes, type Origem } from "./sessoes.ts";

const { logInfo, logWarning } = makeComponentLogger("joca-janela");
const lerAcao = Schema.decodeUnknownOption(JocaOverlayAction);
const escreverBase = Schema.encodeSync(AncoraJson);
/** Onde a pessoa largou a janela. */
const FICHEIRO = "joca-janela.json";
/** Se a janela rebentar logo a seguir a nascer, tentar outra vez só repetia a falha. */
const VIDA_MINIMA_MS = 10_000;

type Ouvinte = (estado: JocaOverlayState) => void;

interface Ligacao {
  readonly sincronizar: (sessao: JocaOverlaySession, origem: Origem) => JocaOverlaySyncResult;
  readonly acabarDaPagina: () => void;
  readonly subir: () => void;
}

const ouvintes = new Set<Ouvinte>();
let ligacao: Ligacao | undefined;

export function sincronizarJanela(
  sessao: JocaOverlaySession,
  origem: Origem = "principal",
): JocaOverlaySyncResult {
  return (
    ligacao?.sincronizar(sessao, origem) ?? {
      shown: false,
      revision: sessao.revision,
      reason: "unavailable",
    }
  );
}

export function ouvirJanela(ouvinte: Ouvinte): () => void {
  ouvintes.add(ouvinte);
  return () => ouvintes.delete(ouvinte);
}

export const acabarSessoesDaPagina = (): void => ligacao?.acabarDaPagina();

/** Volta a pô-la por cima do que o agente desenhar: o «Parar» nunca fica tapado. */
export const subirJanela = (): void => ligacao?.subir();

/** `electron`: para os testes, que não têm um. */
export const startJanela = Effect.fnUntraced(function* (
  electron: Pick<typeof Electron, "BrowserWindow" | "screen"> = Electron,
) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const desktopState = yield* DesktopState.DesktopState;
  const fileSystem = yield* FileSystem.FileSystem;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  // Só o que acontece dentro de um span vivo chega ao `desktop.trace.ndjson`.
  const registar = (registo: Effect.Effect<void>) =>
    void runFork(registo.pipe(Effect.withSpan("joca.janela.registo")));
  const darwin = environment.platform === "darwin";
  const ficheiro = environment.path.join(environment.stateDir, FICHEIRO);
  const guardada = yield* fileSystem.readFileString(ficheiro).pipe(
    Effect.map(lerAncora),
    Effect.orElseSucceed(() => null),
  );
  const preload = environment.path.join(environment.dirname, "joca-janela-preload.cjs");

  let janela: Electron.BrowserWindow | undefined;
  let carregada = false;
  let base: Base | undefined = guardada ?? undefined;
  let gravacao: Fiber.Fiber<void> | undefined;
  let comTeclado = false;
  const relogios = new Map<string, Fiber.Fiber<void>>();

  const enviarAPagina = (estado: JocaOverlayState) =>
    Effect.map(electronWindow.main, (main) => {
      if (Option.isSome(main)) main.value.webContents.send(channels.state, estado);
    });
  const publicar = (estado: JocaOverlayState) => {
    for (const ouvinte of ouvintes) {
      try {
        ouvinte(estado);
      } catch (cause) {
        // Uma área que falha não pode calar as outras: o «Parar» também passa por aqui.
        const { owner, action } = estado;
        registar(logWarning("a small window listener failed", { owner, action, cause }));
      }
    }
    runFork(enviarAPagina(estado));
  };
  const pararRelogio = (sessionId: string) => {
    const relogio = relogios.get(sessionId);
    if (relogio === undefined) return;
    relogios.delete(sessionId);
    runFork(Fiber.interrupt(relogio));
  };
  // Escondida ou minimizada, a app abrandava os relógios e a conversa com eles.
  let acordada = false;
  const manterAcordada = () => {
    const quer = sessoes.temDaPagina();
    if (quer === acordada) return;
    acordada = quer;
    runFork(
      Effect.map(electronWindow.main, (main) => {
        if (Option.isSome(main) && !main.value.isDestroyed()) {
          holdBackgroundThrottlingOff(main.value.webContents, "small-window", quer);
        }
      }),
    );
  };
  const sessoes = criarSessoes((estado) => {
    if (estado.modes.length === 0) pararRelogio(estado.sessionId);
    manterAcordada();
    publicar(estado);
  });

  /** The position not on disk yet: the app may close before the wait is over. */
  let porGravar: string | undefined;
  const escreverSitio = Effect.suspend(() => {
    const texto = porGravar;
    if (texto === undefined) return Effect.void;
    return fileSystem.writeFileString(ficheiro, texto).pipe(
      Effect.andThen(
        Effect.sync(() => {
          if (porGravar === texto) porGravar = undefined;
        }),
      ),
      Effect.catch((cause) =>
        logWarning("could not save the small window position", { ficheiro, cause }),
      ),
      Effect.withSpan("joca.janela.gravarSitio"),
    );
  });
  const guardarSitio = () => {
    if (base === undefined) return;
    porGravar = escreverBase(base);
    if (gravacao !== undefined) runFork(Fiber.interrupt(gravacao));
    // No Linux cada passo do arrasto avisa: grava-se quando para.
    gravacao = runFork(Effect.sleep(500).pipe(Effect.andThen(escreverSitio)));
  };
  const ajustarTeclado = () => {
    const window = janela;
    const quer = sessoes.aEscrever();
    if (window === undefined || window.isDestroyed() || quer === comTeclado) return;
    comTeclado = quer;
    window.setFocusable(quer);
    // O Windows volta a pô-la na barra de tarefas quando passa a aceitar o teclado.
    window.setSkipTaskbar(true);
    if (quer) window.focus();
    else window.blur();
  };

  const destruir = () => {
    const window = janela;
    janela = undefined;
    carregada = false;
    comTeclado = false;
    if (window !== undefined && !window.isDestroyed()) window.destroy();
  };

  // Só na volta seguinte: «Parar» fecha a linha do agente e abre logo a de «Parado», e quem carregou
  // no botão ainda está dentro de um evento desta janela.
  let aFechar = false;
  let insistiu = false;
  const fecharSeVazia = () => {
    if (aFechar || janela === undefined) return;
    aFechar = true;
    runFork(
      Effect.yieldNow.pipe(
        Effect.andThen(
          Effect.sync(() => {
            aFechar = false;
            if (sessoes.lista().length > 0) return;
            insistiu = false;
            destruir();
          }),
        ),
      ),
    );
  };

  const desenhar = (repor = false) => {
    ajustarTeclado();
    const linhas = sessoes.lista();
    if (linhas.length === 0) return fecharSeVazia();
    const window = janela;
    if (window === undefined || window.isDestroyed() || !carregada) return;
    window.webContents.send(channels.rows, linhas);
    const visivel = window.isVisible();
    const ecra =
      visivel || base !== undefined
        ? electron.screen.getDisplayNearestPoint(
            base === undefined
              ? window.getBounds()
              : { x: Math.round(base.x), y: Math.round(base.y) },
          )
        : electron.screen.getDisplayNearestPoint(electron.screen.getCursorScreenPoint());
    const altura = linhas.reduce((soma, { view }) => soma + alturaDaLinha(view), 0);
    const novos = limites({ altura, workArea: ecra.workArea, base });
    const atuais = window.getBounds();
    if (repor || novos.height !== atuais.height || !visivel) window.setBounds(novos);
    window.setIgnoreMouseEvents(
      cliquesPassam() || !linhas.some(({ view }) => view.buttons?.length || view.edit),
    );
    if (visivel) return;
    window.showInactive();
    // O Windows pode pôr outra janela «sempre à frente» por cima; isto sobe sem ativar.
    window.moveTop();
  };
  // O monitor onde estava pode ter desaparecido ou mudado de tamanho.
  const reporNoEcra = () => desenhar(true);
  let aSeguirOsEcras = false;

  const mostrarPrincipal = Effect.flatMap(electronWindow.main, (main) =>
    Option.isSome(main) ? electronWindow.reveal(main.value) : Effect.void,
  );
  const receber = (pedido: JocaOverlayAction) => {
    const botao = sessoes
      .lista()
      .find(({ sessionId }) => sessionId === pedido.sessionId)
      ?.view.buttons?.find(({ action }) => action === pedido.action);
    const estado = sessoes.agir(pedido);
    if (estado === undefined) {
      registar(
        logWarning("a small window button had nobody to answer it", { action: pedido.action }),
      );
      // A linha que a pessoa vê já não é a que existe.
      desenhar();
      return;
    }
    // Um botão que «não faz nada» distingue-se assim de um clique que nunca chegou.
    registar(
      logInfo("small window button pressed", { owner: estado.owner, action: estado.action }),
    );
    ajustarTeclado();
    if (botao?.reveal) runFork(mostrarPrincipal);
    publicar(estado);
  };

  const criar = (): boolean => {
    if (janela !== undefined && !janela.isDestroyed()) return true;
    // A sair, uma janela nova voltava a prender a app.
    if (Ref.getUnsafe(desktopState.quitting)) return false;
    // Fechada pelo sistema: a página nova ainda não carregou nem tem o teclado.
    destruir();
    const nascida = performance.now();
    try {
      const window = new electron.BrowserWindow({
        ...limites({
          altura: 0,
          workArea: electron.screen.getPrimaryDisplay().workArea,
          base: undefined,
        }),
        ...opcoesDaJanela(environment.platform),
        focusable: false,
        show: false,
        title: environment.displayName,
        // Sem `backgroundThrottling: false`: com ele e sem foco, o Electron deixa de entregar os
        // cliques depois de a página se esconder, também ao bloquear ou desligar o ecrã
        // (electron/electron#56379).
        webPreferences: {
          preload,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      janela = window;
      window.setAlwaysOnTop(true, "screen-saver");
      window.setContentProtection(true);
      if (darwin) {
        window.setVisibleOnAllWorkspaces(true, {
          visibleOnFullScreen: true,
          skipTransformProcessType: true,
        });
      }
      window.on("will-move", (_event, bounds) => {
        base = baseDe(bounds);
      });
      if (environment.platform === "linux") {
        window.on("move", () => {
          base = baseDe(window.getBounds());
          guardarSitio();
        });
      } else window.on("moved", guardarSitio);
      // Fechar a janela (Alt+F4 enquanto se escreve) vale o botão de fechar de cada linha.
      window.on("close", (event) => {
        if (Ref.getUnsafe(desktopState.quitting)) return;
        const fechos = sessoes
          .lista()
          .flatMap(({ sessionId, view: { closeAction: action } }) =>
            action === undefined ? [] : [{ sessionId, action }],
          );
        if (fechos.length === 0) return;
        event.preventDefault();
        fechos.forEach(receber);
      });
      if (!aSeguirOsEcras) {
        aSeguirOsEcras = true;
        electron.screen.on("display-removed", reporNoEcra);
        electron.screen.on("display-metrics-changed", reporNoEcra);
      }
      const falhar = (motivo: string, detalhe: Record<string, unknown>) => {
        if (janela !== window) return;
        registar(logWarning(motivo, detalhe));
        destruir();
        // What was being rewritten is let go, or the new window would take the keyboard with no form.
        sessoes.largarEscrita().forEach(publicar);
        if (sessoes.lista().length === 0) return;
        if (performance.now() - nascida > VIDA_MINIMA_MS) {
          insistiu = false;
          criar();
        } else if (!insistiu) {
          // Sem janela não há «Parar» à vista: tenta outra vez, mas só uma.
          insistiu = true;
          runFork(
            Effect.sleep("2 seconds").pipe(
              Effect.andThen(
                Effect.sync(() => {
                  if (sessoes.lista().length > 0) criar();
                }),
              ),
            ),
          );
        }
      };
      const contents = window.webContents;
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (event) => event.preventDefault());
      contents.on("render-process-gone", (_event, { reason, exitCode }) =>
        falhar("the small window crashed", { reason, exitCode }),
      );
      contents.on("did-fail-load", (_event, errorCode, errorDescription) =>
        falhar("the small window did not load", { errorCode, errorDescription }),
      );
      contents.once("did-finish-load", () => {
        if (janela !== window) return;
        carregada = true;
        desenhar();
      });
      // Só esta janela fala neste canal: `contents.ipc` não recebe de mais nenhuma.
      contents.ipc.on(channels.action, (_event, raw: unknown) => {
        const pedido = Option.getOrUndefined(lerAcao(raw));
        if (pedido !== undefined) receber(pedido);
        else registar(logWarning("the small window sent something unreadable"));
      });
      void window
        .loadURL(
          `data:text/html;charset=utf-8;base64,${Buffer.from(janelaHtml).toString("base64")}`,
        )
        .catch(() => undefined);
      return true;
    } catch (cause) {
      registar(logWarning("could not create the small window", { cause }));
      destruir();
      return false;
    }
  };

  const largarPassagem = ouvirPassagem(() => desenhar());
  ligacao = {
    subir: () => {
      if (janela !== undefined && !janela.isDestroyed() && janela.isVisible()) janela.moveTop();
    },
    sincronizar: (sessao, origem) => {
      if (sessoes.aplicar(sessao, origem) === "antiga") {
        const revision = Math.max(0, sessoes.revisao(sessao.sessionId));
        const shown = sessoes.lista().some(({ sessionId }) => sessionId === sessao.sessionId);
        return { shown, revision, reason: "stale" };
      }
      pararRelogio(sessao.sessionId);
      const { closeAfterMs } = sessao.view;
      if (sessao.modes.length > 0 && closeAfterMs !== undefined) {
        relogios.set(
          sessao.sessionId,
          runFork(
            Effect.sleep(closeAfterMs).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  relogios.delete(sessao.sessionId);
                  sessoes.acabar(sessao.sessionId);
                  desenhar();
                }),
              ),
            ),
          ),
        );
      }
      const pronta = sessoes.lista().length === 0 || criar();
      desenhar();
      if (pronta) return { shown: sessao.modes.length > 0, revision: sessao.revision };
      return { shown: false, revision: sessao.revision, reason: "unavailable" };
    },
    acabarDaPagina: () => {
      sessoes.acabarDe("pagina");
      desenhar();
    },
  };
  yield* Effect.addFinalizer(() => escreverSitio);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      ligacao = undefined;
      largarPassagem();
      for (const sessionId of relogios.keys()) pararRelogio(sessionId);
      if (aSeguirOsEcras) {
        electron.screen.off("display-removed", reporNoEcra);
        electron.screen.off("display-metrics-changed", reporNoEcra);
      }
      destruir();
    }),
  );
});
