// Joca Studio — ASSIST, JOCA-OLHO: a janela flutuante do JOCA (rota `#/joca`), transparente, do
// tamanho do conteúdo, a deixar passar o rato nas zonas vazias. Esconder é destruir e mostrar é criar;
// abre-a `jocaAssistantWindowEnabled` (via `syncAssistantWindow`) ou a bandeja. A posição do olho fica
// em `<stateDir>/joca-assistente-janela.json`; enquanto a janela existe, a tecla global fala com o JOCA.
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../../app/DesktopObservability.ts";
import * as DesktopState from "../../app/DesktopState.ts";
import { getDesktopUrl } from "../../electron/ElectronProtocol.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { DesktopIpcUntrustedSenderError, makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import * as DesktopWindow from "../../window/DesktopWindow.ts";
import { ouvirAtalho, pedirAtalho } from "../atalhos/atalhos.ts";
import { cliquesPassam, ouvirPassagem } from "../controlo/passagem.ts";
import { aceleradorDoJoca, registarAtalho } from "./atalho.ts";
import {
  ATRAVESSAR_INICIAL,
  AlvoNaPrincipal,
  ItemDoMenu,
  opcoesDaJanela,
  pedidoDeRato,
  PedidoDeMenu,
} from "./flutuante.ts";
import {
  AncoraJson,
  ancoraNumEcra,
  defaultAssistantAnchor,
  type Disposicao,
  lerAncora,
  limitesDaJanela,
  type Ponto,
  PRESENCA,
  type Retangulo,
  type Tamanho,
} from "./geometria.ts";
import {
  JOCA_ASSISTANT_DRAG_CHANNEL,
  JOCA_ASSISTANT_HOTKEY_CHANNEL,
  JOCA_ASSISTANT_LAYOUT_CHANNEL,
  JOCA_ASSISTANT_MENU_CHANNEL,
  JOCA_ASSISTANT_MOUSE_CHANNEL,
  JOCA_ASSISTANT_OPEN_MAIN_CHANNEL,
  JOCA_ASSISTANT_OPEN_REQUESTED_CHANNEL,
  JOCA_ASSISTANT_SYNC_CHANNEL,
  JOCA_ASSISTANT_TALK_CHANNEL,
} from "./janelaChannel.ts";
import { isAssistantSender, setAssistantToggle, setAssistantWebContents } from "./registo.ts";

type Servicos =
  | DesktopEnvironment.DesktopEnvironment
  | DesktopState.DesktopState
  | ElectronShell.ElectronShell
  | ElectronWindow.ElectronWindow
  | FileSystem.FileSystem;

const FILE_NAME = "joca-assistente-janela.json";
const READY_TIMEOUT_SECONDS = 30;

const { logWarning } = makeComponentLogger("joca-assistente");
const encodeAncora = Schema.encodeEffect(AncoraJson);

const DisposicaoSchema = Schema.Struct({
  lado: Schema.Literals(["esquerda", "direita"]),
  vertical: Schema.Literals(["cima", "baixo"]),
});

interface Aberta {
  readonly window: Electron.BrowserWindow;
  readonly platform: NodeJS.Platform;
  /** Canto superior esquerdo do olho. */
  ancora: Ponto;
  /** O que o renderer mediu, em px CSS; a janela é isto × zoom + a margem da sombra. */
  conteudo: Tamanho;
  disposicao: Disposicao;
  aberto: boolean;
  atalho: ReturnType<typeof registarAtalho> | undefined;
  /** Fica verdadeira no primeiro `setAssistantLayout` do renderer; só então a janela aparece. */
  pronta: boolean;
  origemDoArrasto: Ponto | undefined;
  readonly pararRelogio: () => void;
}

// minimo: estado de módulo (como `historico.ts`); há uma só janela do JOCA por processo.
let aberta: Aberta | undefined;
let ultimoPedido: boolean | undefined;
let abrirPendente: AlvoNaPrincipal | null = null;
// Abrir lê o ficheiro da posição; o trinco impede duas janelas e mantém a ordem de abrir e fechar.
const trinco = Semaphore.makeUnsafe(1);

function largar(window: Electron.BrowserWindow): void {
  if (aberta?.window !== window) return;
  aberta.pararRelogio();
  aberta.atalho?.largar();
  aberta = undefined;
  setAssistantWebContents(undefined);
}

function destruir(window: Electron.BrowserWindow): void {
  if (!window.isDestroyed()) window.destroy();
  largar(window);
}

const fecharAgora = Effect.sync(() => {
  if (aberta !== undefined) destruir(aberta.window);
});

const fecharComAviso = (
  window: Electron.BrowserWindow,
  motivo: string,
  detalhe?: Record<string, unknown>,
) => logWarning(motivo, detalhe).pipe(Effect.andThen(Effect.sync(() => destruir(window))));

const areaDeTrabalho = (ancora: Ponto): Retangulo =>
  Electron.screen.getDisplayMatching({ ...ancora, ...PRESENCA }).workArea;

function aplicarRato(
  window: Electron.BrowserWindow,
  atravessar: boolean,
  platform: NodeJS.Platform,
) {
  const { ignore, forward } = pedidoDeRato(atravessar || cliquesPassam(), platform);
  window.setIgnoreMouseEvents(ignore, { forward });
}

// Sempre os quatro valores: mover só a posição faz a janela mudar de tamanho com o ecrã a 125 %/150 %.
// Durante o arrasto a disposição fica fixa, para os balões não saltarem de lado.
function aplicarLimites(estado: Aberta): ReturnType<typeof limitesDaJanela> {
  const limites = limitesDaJanela({
    ancora: estado.ancora,
    conteudo: estado.conteudo,
    zoom: estado.window.webContents.getZoomFactor(),
    workArea: areaDeTrabalho(estado.ancora),
    ...(estado.origemDoArrasto === undefined ? {} : { disposicao: estado.disposicao }),
  });
  estado.window.setBounds(limites.bounds);
  estado.disposicao = limites.disposicao;
  return limites;
}

const ficheiroDaAncora = Effect.map(DesktopEnvironment.DesktopEnvironment, (environment) =>
  environment.path.join(environment.stateDir, FILE_NAME),
);

const ancoraInicial = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const file = yield* ficheiroDaAncora;
  const raw = yield* fileSystem.readFileString(file).pipe(
    Effect.catch((cause) =>
      cause.reason._tag === "NotFound"
        ? Effect.undefined
        : logWarning("could not read the saved position; using the default corner", {
            file,
            cause,
          }).pipe(Effect.as(undefined)),
    ),
  );
  const guardada = raw === undefined ? null : lerAncora(raw);
  if (raw !== undefined && guardada === null) {
    yield* logWarning("the saved position is not valid; using the default corner", { file });
  }
  const areas = Electron.screen.getAllDisplays().map((display) => display.workArea);
  return guardada !== null && ancoraNumEcra(guardada, areas)
    ? guardada
    : defaultAssistantAnchor(Electron.screen.getPrimaryDisplay().workArea);
});

const gravarAncora = Effect.fn("joca.assistente.gravarAncora")(function* (ancora: Ponto) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const file = yield* ficheiroDaAncora;
  const temporary = `${file}.${SecureRandom.uuidV4Unsafe()}.tmp`;
  yield* fileSystem.makeDirectory(environment.path.dirname(file), { recursive: true }).pipe(
    Effect.andThen(encodeAncora(ancora)),
    Effect.flatMap((json) => fileSystem.writeFileString(temporary, json)),
    Effect.andThen(fileSystem.rename(temporary, file)),
    Effect.tapError(() => fileSystem.remove(temporary).pipe(Effect.ignore)),
    Effect.catch((cause) =>
      logWarning("could not save the assistant window position", { file, cause }),
    ),
  );
});

const criar: Effect.Effect<void, never, Servicos> = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const desktopState = yield* DesktopState.DesktopState;
  const electronShell = yield* ElectronShell.ElectronShell;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const runFork = Effect.runForkWith(yield* Effect.context<Servicos>());
  const platform = environment.platform;
  const darwin = platform === "darwin";

  const inicial = yield* ancoraInicial;
  if (aberta !== undefined || (yield* Ref.get(desktopState.quitting))) return;
  // Fora do macOS a app fecha com a última janela: sem principal para seguir, o JOCA mantinha-a viva.
  const principal = yield* electronWindow.main;
  if (!darwin && Option.isNone(principal)) {
    yield* logWarning("no main window to follow; the assistant window stays closed");
    return;
  }

  // Antes de a página medir, a janela tem só o olho (o zoom ainda é o de omissão).
  const limites = limitesDaJanela({
    ancora: inicial,
    conteudo: PRESENCA,
    zoom: 1,
    workArea: areaDeTrabalho(inicial),
  });
  const window = yield* electronWindow.create(
    {
      ...limites.bounds,
      ...opcoesDaJanela(platform),
      show: false,
      title: "Joca Studio",
      webPreferences: {
        preload: environment.preloadPath,
        // Escondida, a janela não pintava a primeira vez; volta a ligar-se quando fica pronta.
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    },
    { auxiliary: true },
  );

  let relogio: Fiber.Fiber<void> | undefined = runFork(
    Effect.sleep(`${READY_TIMEOUT_SECONDS} seconds`).pipe(
      Effect.andThen(
        Effect.suspend(() => {
          relogio = undefined;
          return fecharComAviso(window, "the assistant window never reported ready; closing it", {
            timeoutSeconds: READY_TIMEOUT_SECONDS,
          });
        }),
      ),
    ),
  );
  const estado: Aberta = {
    window,
    platform,
    ancora: limites.olho,
    conteudo: PRESENCA,
    disposicao: limites.disposicao,
    aberto: false,
    atalho: undefined,
    pronta: false,
    origemDoArrasto: undefined,
    pararRelogio: () => {
      if (relogio === undefined) return;
      const fiber = relogio;
      relogio = undefined;
      runFork(Fiber.interrupt(fiber));
    },
  };
  aberta = estado;

  window.once("closed", () => largar(window));
  if (Option.isSome(principal) && !darwin) {
    const main = principal.value;
    const aoFecharPrincipal = () => destruir(window);
    main.once("closed", aoFecharPrincipal);
    window.once("closed", () => {
      if (!main.isDestroyed()) main.off("closed", aoFecharPrincipal);
    });
  }
  window.setAlwaysOnTop(true, darwin ? "floating" : "normal");
  if (darwin) {
    window.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      // Electron's temporary UIElement transformation would remove the app from the Dock.
      skipTransformProcessType: true,
    });
  }
  // Nunca uma janela invisível a apanhar cliques: nasce a deixar passar o rato e volta a isso se a
  // página parar (Electron: `forward` falha com uma app em administrador à frente, no Windows).
  aplicarRato(window, ATRAVESSAR_INICIAL, platform);
  const largarPassagem = ouvirPassagem(() => {
    if (!window.isDestroyed()) aplicarRato(window, ATRAVESSAR_INICIAL, platform);
  });
  window.once("closed", largarPassagem);
  window.on("unresponsive", () => {
    if (window.isDestroyed()) return;
    aplicarRato(window, true, platform);
    runFork(logWarning("the assistant window is unresponsive; letting the mouse through"));
  });

  const contents = window.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (Option.isSome(ElectronShell.parseWebExternalUrl(url))) {
      runFork(electronShell.openExternal(url));
    }
    return { action: "deny" };
  });
  // A rota muda por hash, que não passa aqui. Só passa a própria app (o «recarregar» de um ecrã
  // de erro), como na principal; qualquer outra navegação tirava a janela da app.
  const applicationUrl = getDesktopUrl(environment.isDevelopment);
  contents.on("will-navigate", (event, url) => {
    if (!DesktopWindow.isSameOriginRendererNavigation({ applicationUrl, navigationUrl: url })) {
      event.preventDefault();
    }
  });
  contents.on("render-process-gone", (_event, details) => {
    runFork(
      fecharComAviso(window, "the assistant window render process is gone; closing it", {
        reason: details.reason,
        exitCode: details.exitCode,
      }),
    );
  });
  contents.on("did-fail-load", (_event, errorCode, errorDescription, url, isMainFrame) => {
    if (!isMainFrame) return;
    runFork(
      fecharComAviso(window, "the assistant window failed to load; closing it", {
        errorCode,
        errorDescription,
        url,
      }),
    );
  });

  // A 1.ª tecla abre e começa o ditado, a 2.ª envia: isso decide o renderer.
  const atalho = registarAtalho({
    platform,
    pedir: pedirAtalho,
    ouvir: ouvirAtalho,
    aoCarregar: () => {
      if (aberta !== estado || !estado.pronta || window.isDestroyed()) return;
      window.focus();
      contents.send(JOCA_ASSISTANT_TALK_CHANNEL);
    },
  });
  estado.atalho = atalho;
  if (!atalho.registered) {
    yield* logWarning("the JOCA shortcut is taken by another app", {
      accelerator: atalho.accelerator,
    });
  }

  // O IPC só responde a remetentes registados: regista-se antes de o renderer poder chamar.
  setAssistantWebContents(contents);
  // Uma falha chega pelo `did-fail-load` acima.
  void window.loadURL(`${applicationUrl}#/joca`).catch(() => undefined);
}).pipe(
  Effect.catchCause((cause) =>
    logWarning("failed to open the assistant window", { cause }).pipe(Effect.andThen(fecharAgora)),
  ),
);

const abrir = trinco.withPermit(criar);
const fechar = trinco.withPermit(fecharAgora);
const alternar = trinco.withPermit(
  Effect.suspend(() => (aberta === undefined ? criar : fecharAgora)),
);

export const startJanelaAssistente = Effect.fn("joca.assistente.start")(function* () {
  const runFork = Effect.runForkWith(yield* Effect.context<Servicos>());
  setAssistantToggle(() => void runFork(alternar));
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      setAssistantToggle(undefined);
      if (aberta !== undefined) destruir(aberta.window);
    }),
  );
});

/** A janela do JOCA registada, viva, quando o pedido vem do renderer dela. */
const daJanelaDoJoca = (event: Parameters<typeof isAssistantSender>[0] | undefined) =>
  event !== undefined && isAssistantSender(event) && aberta !== undefined ? aberta : undefined;

/** A janela principal diz se a definição está ligada e recolhe o pedido «abrir» que estiver à espera. */
export const syncAssistantWindow = makeIpcMethod({
  channel: JOCA_ASSISTANT_SYNC_CHANNEL,
  payload: Schema.Struct({ enabled: Schema.Boolean }),
  result: Schema.Struct({
    openChat: Schema.Boolean,
    alvo: Schema.optionalKey(AlvoNaPrincipal),
  }),
  handler: Effect.fn("joca.assistente.ipc.sync")(function* ({ enabled }, event) {
    const main = yield* (yield* ElectronWindow.ElectronWindow).main;
    if (
      event === undefined ||
      Option.isNone(main) ||
      main.value.webContents.id !== event.sender.id
    ) {
      return { openChat: false };
    }
    // Só a mudança conta: um recarregar da principal não reabre o que a bandeja fechou.
    if (enabled !== ultimoPedido) {
      ultimoPedido = enabled;
      yield* enabled ? abrir : fechar;
    }
    const alvo = abrirPendente;
    abrirPendente = null;
    // `openChat` fica para uma principal que ainda não lê o `alvo`.
    return alvo === null ? { openChat: false } : { openChat: alvo.tipo === "chat", alvo };
  }),
});

/**
 * O renderer diz o tamanho do conteúdo e se está aberto; a janela acompanha-o e devolve para que
 * lado abrem os balões. A primeira chamada é também o «estou pronta» que faz a janela aparecer.
 */
export const setAssistantLayout = makeIpcMethod({
  channel: JOCA_ASSISTANT_LAYOUT_CHANNEL,
  payload: Schema.Struct({ width: Schema.Finite, height: Schema.Finite, aberto: Schema.Boolean }),
  result: DisposicaoSchema,
  handler: Effect.fn("joca.assistente.ipc.layout")(function* ({ width, height, aberto }, event) {
    const estado = daJanelaDoJoca(event);
    if (estado === undefined) {
      return yield* new DesktopIpcUntrustedSenderError({ channel: JOCA_ASSISTANT_LAYOUT_CHANNEL });
    }
    return yield* Effect.sync(() => {
      const abriu = aberto && !estado.aberto;
      estado.conteudo = { width, height };
      estado.aberto = aberto;
      const { disposicao } = aplicarLimites(estado);
      if (!estado.pronta) {
        estado.pronta = true;
        estado.pararRelogio();
        estado.window.showInactive();
        estado.window.webContents.setBackgroundThrottling(true);
      } else if (abriu) {
        estado.window.focus();
      }
      return disposicao;
    });
  }),
});

/** Arrastar o olho: `dx`/`dy` são o deslocamento do ponteiro desde o `start`, em DIP. */
export const dragAssistantWindow = makeIpcMethod({
  channel: JOCA_ASSISTANT_DRAG_CHANNEL,
  payload: Schema.Struct({
    phase: Schema.Literals(["start", "move", "end"]),
    dx: Schema.Finite,
    dy: Schema.Finite,
  }),
  result: DisposicaoSchema,
  handler: Effect.fn("joca.assistente.ipc.drag")(function* ({ phase, dx, dy }, event) {
    const estado = daJanelaDoJoca(event);
    if (estado === undefined) {
      return yield* new DesktopIpcUntrustedSenderError({ channel: JOCA_ASSISTANT_DRAG_CHANNEL });
    }
    if (!estado.pronta) return estado.disposicao;
    if (phase === "start") {
      estado.origemDoArrasto = estado.ancora;
      return estado.disposicao;
    }
    const origem = estado.origemDoArrasto;
    if (origem === undefined) return estado.disposicao;
    estado.ancora = { x: Math.round(origem.x + dx), y: Math.round(origem.y + dy) };
    if (phase === "move") return aplicarLimites(estado).disposicao;
    // Fica onde se largou; os balões passam para o lado com mais espaço.
    estado.origemDoArrasto = undefined;
    const { olho, disposicao } = aplicarLimites(estado);
    estado.ancora = olho;
    yield* gravarAncora(olho);
    return disposicao;
  }),
});

/** O renderer pede para deixar passar o rato (zonas vazias) ou apanhá-lo (olho, balões, linha). */
export const setAssistantMouseThrough = makeIpcMethod({
  channel: JOCA_ASSISTANT_MOUSE_CHANNEL,
  payload: Schema.Struct({ atravessar: Schema.Boolean }),
  result: Schema.Void,
  handler: Effect.fn("joca.assistente.ipc.mouse")(function* ({ atravessar }, event) {
    const estado = daJanelaDoJoca(event);
    if (estado === undefined) return;
    yield* Effect.sync(() => aplicarRato(estado.window, atravessar, estado.platform));
  }),
});

const MenuEscolhido = Schema.Struct({ id: Schema.NullOr(ItemDoMenu.fields.id) });
type MenuEscolhido = typeof MenuEscolhido.Type;

/** O menu nativo do olho, com os rótulos já traduzidos; devolve o item escolhido ou `null`. */
export const showAssistantMenu = makeIpcMethod({
  channel: JOCA_ASSISTANT_MENU_CHANNEL,
  payload: PedidoDeMenu,
  result: MenuEscolhido,
  handler: Effect.fn("joca.assistente.ipc.menu")(function* ({ items }, event) {
    const estado = daJanelaDoJoca(event);
    if (estado === undefined || items.length === 0) return { id: null };
    return yield* Effect.callback<MenuEscolhido>((resume) => {
      let feito = false;
      const escolher = (id: MenuEscolhido["id"]) => {
        if (feito) return;
        feito = true;
        resume(Effect.succeed({ id }));
      };
      try {
        Electron.Menu.buildFromTemplate(
          items.map((item) => ({
            label: item.label,
            enabled: item.enabled,
            click: () => escolher(item.id),
          })),
        ).popup({
          window: estado.window,
          // The menu closes before the item's `click` runs; a later click must win over "nothing".
          callback: () => setImmediate(() => escolher(null)),
        });
      } catch (cause) {
        if (feito) return;
        feito = true;
        resume(
          logWarning("could not show the assistant menu", { cause }).pipe(Effect.as({ id: null })),
        );
      }
    });
  }),
});

/**
 * A tecla global e se ficou registada; responde à principal (Definições) e à janela do JOCA.
 * `janela: false` = ainda não se tentou registar (sem janela, ou a meio de a criar), não «ocupada».
 */
export const readAssistantHotkey = makeIpcMethod({
  channel: JOCA_ASSISTANT_HOTKEY_CHANNEL,
  payload: Schema.Void,
  result: Schema.Struct({
    accelerator: Schema.String,
    registered: Schema.Boolean,
    janela: Schema.Boolean,
    platform: Schema.Literals(["win32", "darwin", "linux"]),
  }),
  handler: Effect.fn("joca.assistente.ipc.hotkey")(function* () {
    const { platform } = yield* DesktopEnvironment.DesktopEnvironment;
    const atalho = aberta?.atalho;
    return {
      accelerator: atalho?.accelerator ?? aceleradorDoJoca(platform),
      registered: atalho?.registered ?? false,
      janela: atalho !== undefined,
      platform: platform === "win32" || platform === "darwin" ? platform : "linux",
    } as const;
  }),
});

/** Mostra a janela principal e pede-lhe o alvo; se ela ainda não ouve, o pedido espera o `sync`. */
export const openAssistantInMain = makeIpcMethod({
  channel: JOCA_ASSISTANT_OPEN_MAIN_CHANNEL,
  payload: Schema.UndefinedOr(AlvoNaPrincipal),
  result: Schema.Void,
  handler: Effect.fn("joca.assistente.ipc.openMain")(function* (alvo, event) {
    if (daJanelaDoJoca(event) === undefined) return;
    // O último pedido ganha.
    abrirPendente = alvo ?? { tipo: "chat" };
    const desktopWindow = yield* DesktopWindow.DesktopWindow;
    yield* desktopWindow.revealOrCreateMain.pipe(
      Effect.flatMap((main) =>
        Effect.sync(() => {
          if (!main.isDestroyed()) main.webContents.send(JOCA_ASSISTANT_OPEN_REQUESTED_CHANNEL);
        }),
      ),
      Effect.catchCause((cause) =>
        logWarning("could not show the main window; the open request stays pending", { cause }),
      ),
    );
  }),
});
