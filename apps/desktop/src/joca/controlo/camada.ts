// A camada por cima de tudo onde o agente aponta e desenha: uma janela transparente por monitor, que
// deixa passar sempre o rato, nunca recebe o teclado e não entra nas capturas de ecrã. Só existe
// enquanto há alguma coisa para mostrar.
import * as Electron from "electron";

import { opcoesDaJanela } from "../assistente/flutuante.ts";
import { type Desenho, porMonitor, type Traco } from "./desenho.ts";
import camadaHtml from "./camada.html?raw";

interface Aberta {
  readonly window: Electron.BrowserWindow;
  tracos: ReadonlyArray<Traco>;
  carregada: boolean;
}

export interface Camada {
  readonly mostrar: (desenhos: ReadonlyArray<Desenho>) => void;
  readonly destruir: () => void;
}

/** `aoAparecer`: para quem tem de ficar por cima da camada, como o botão «Parar». */
export function criarCamada(
  platform: NodeJS.Platform,
  aoAparecer: () => void,
  opcoes: {
    readonly falhou: (cause: unknown) => void;
    readonly nasCapturas?: boolean;
    readonly electron?: Pick<typeof Electron, "BrowserWindow" | "screen">;
  },
): Camada {
  const electron = opcoes.electron ?? Electron;
  const abertas = new Map<number, Aberta>();
  let ultimos: ReadonlyArray<Desenho> = [];
  /** Ligado no primeiro desenho: os monitores só se podem ouvir com a app pronta. */
  let aOuvir = false;

  const fechar = (id: number) => {
    const aberta = abertas.get(id);
    abertas.delete(id);
    if (aberta !== undefined && !aberta.window.isDestroyed()) aberta.window.destroy();
  };

  const enviar = ({ window, tracos, carregada }: Aberta) => {
    if (!carregada || window.isDestroyed()) return;
    // Só dados em JSON: a página escreve os textos com `textContent`.
    void window.webContents
      .executeJavaScript(`mostrar(${JSON.stringify(tracos)})`)
      .catch(opcoes.falhou);
    if (window.isVisible()) return;
    window.showInactive();
    window.moveTop();
    aoAparecer();
  };

  const abrir = (id: number, bounds: Electron.Rectangle, tracos: ReadonlyArray<Traco>) => {
    const window = new electron.BrowserWindow({
      ...bounds,
      ...opcoesDaJanela(platform),
      focusable: false,
      movable: false,
      show: false,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const aberta: Aberta = { window, tracos, carregada: false };
    abertas.set(id, aberta);
    window.setAlwaysOnTop(true, "screen-saver");
    window.setIgnoreMouseEvents(true);
    window.setContentProtection(opcoes.nasCapturas !== true);
    if (platform === "darwin") {
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      });
    }
    // Segunda vez: com escalas diferentes entre monitores, o Windows erra o tamanho à primeira.
    window.setBounds(bounds);
    window.webContents.once("did-finish-load", () => {
      aberta.carregada = true;
      enviar(aberta);
    });
    window.webContents.once("render-process-gone", () => fechar(id));
    void window
      .loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(camadaHtml).toString("base64")}`)
      .catch(opcoes.falhou);
  };

  const mostrar = (desenhos: ReadonlyArray<Desenho>) => {
    ultimos = desenhos;
    try {
      const monitores = desenhos.length === 0 ? [] : electron.screen.getAllDisplays();
      if (monitores.length > 0) ouvirMonitores(true);
      const novos = porMonitor(desenhos, monitores, (ponto) =>
        platform === "win32"
          ? electron.screen.screenToDipPoint({
              x: Math.round(ponto.x),
              y: Math.round(ponto.y),
            })
          : ponto,
      );
      // Também a de um monitor que foi desligado: o sistema tinha-a atirado para outro.
      for (const id of abertas.keys()) if (!novos.has(id)) fechar(id);
      for (const { id, bounds } of monitores) {
        const tracos = novos.get(id);
        if (tracos === undefined) continue;
        const aberta = abertas.get(id);
        if (aberta === undefined || aberta.window.isDestroyed()) abrir(id, bounds, tracos);
        else {
          aberta.tracos = tracos;
          aberta.window.setBounds(bounds);
          aberta.window.setBounds(bounds);
          enviar(aberta);
        }
      }
    } catch (cause) {
      opcoes.falhou(cause);
    }
  };

  const refazer = () => mostrar(ultimos);
  const ouvirMonitores = (ligar: boolean) => {
    if (ligar === aOuvir) return;
    aOuvir = ligar;
    const ecra: NodeJS.EventEmitter = electron.screen;
    for (const evento of ["display-added", "display-removed", "display-metrics-changed"]) {
      if (ligar) ecra.on(evento, refazer);
      else ecra.off(evento, refazer);
    }
  };

  return {
    mostrar,
    destruir: () => {
      ouvirMonitores(false);
      ultimos = [];
      for (const id of abertas.keys()) fechar(id);
    },
  };
}
