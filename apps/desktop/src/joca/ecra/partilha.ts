// JOCA: VOZ-LIVE — what must be blacked out of a shared picture, asked by the page as it takes one:
// the windows of password managers, by name and place. Where the system does not say which windows
// there are, a screen or an area is not sent at all. The app's own small window and frame are
// already left out of every capture by the system. No Electron here: see `partilhaSistema`.
// oxlint-disable effecttsgo/global-timers -- the time a reading is waited for, at the Electron edge
import type { JocaScreenBounds } from "@t3tools/contracts";
import { eGestorDePasswords } from "@t3tools/shared/jocaPartilha";

/** A place on the picture, in shares of its width and height. */
export interface ZonaDaImagem {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface OlharDoEcra {
  readonly tapar: ReadonlyArray<ZonaDaImagem>;
  readonly ponteiro: { readonly x: number; readonly y: number } | null;
  /** The picture cannot be trusted to be clean: none is sent. */
  readonly proibido: boolean;
  /** The screens changed since sharing began: what was chosen is no longer where it was. */
  readonly ecrasMudaram?: boolean;
}

export interface JanelaNoEcra {
  /** The number a capture source of this window carries. */
  readonly numero: number;
  /** Its program's name. */
  readonly dono: string;
  readonly titulo: string;
  /** Null when the system does not say where it is. */
  readonly bounds: JocaScreenBounds | null;
  /** Its parts screen by screen, where screens have scales of their own: each is blacked out. */
  readonly partes?: ReadonlyArray<JocaScreenBounds>;
}

/** A screen in physical pixels and in the units a picture's area is given in. */
export interface EcraDoSistema {
  readonly pixeis: JocaScreenBounds;
  readonly dip: JocaScreenBounds;
}

/**
 * A window read in physical pixels, cut by screen, each part scaled as its own screen is. One
 * scale for the whole would leave a piece uncovered on the other screen. Rounded outwards.
 */
export function porEcra(
  janela: JocaScreenBounds,
  ecras: ReadonlyArray<EcraDoSistema>,
): ReadonlyArray<JocaScreenBounds> {
  return ecras.flatMap(({ pixeis, dip }) => {
    const esquerda = Math.max(janela.x, pixeis.x) - pixeis.x;
    const cima = Math.max(janela.y, pixeis.y) - pixeis.y;
    const direita = Math.min(janela.x + janela.width, pixeis.x + pixeis.width) - pixeis.x;
    const baixo = Math.min(janela.y + janela.height, pixeis.y + pixeis.height) - pixeis.y;
    if (direita <= esquerda || baixo <= cima) return [];
    const emX = dip.width / pixeis.width;
    const emY = dip.height / pixeis.height;
    const x = dip.x + Math.floor(esquerda * emX);
    const y = dip.y + Math.floor(cima * emY);
    return [
      {
        x,
        y,
        width: dip.x + Math.ceil(direita * emX) - x,
        height: dip.y + Math.ceil(baixo * emY) - y,
      },
    ];
  });
}

export interface SistemaDoOlhar {
  readonly platform: NodeJS.Platform;
  /** The windows on screen, minimized ones aside; null when the system does not tell. */
  readonly janelas: () => Promise<ReadonlyArray<JanelaNoEcra> | null>;
  /** A window source's title, for where there is no list of windows. */
  readonly nomeDaFonte: (sourceId: string) => Promise<string | null>;
  readonly ponteiro: () => { readonly x: number; readonly y: number };
}

/** Where a window falls on the picture of `area`; null when outside it. */
function noDesenho(janela: JocaScreenBounds, area: JocaScreenBounds): ZonaDaImagem | null {
  const x = Math.max(janela.x, area.x);
  const y = Math.max(janela.y, area.y);
  const width = Math.min(janela.x + janela.width, area.x + area.width) - x;
  const height = Math.min(janela.y + janela.height, area.y + area.height) - y;
  if (width <= 0 || height <= 0) return null;
  return {
    x: (x - area.x) / area.width,
    y: (y - area.y) / area.height,
    width: width / area.width,
    height: height / area.height,
  };
}

const RECUSA: OlharDoEcra = { tapar: [], ponteiro: null, proibido: true };

const eCofre = ({ dono, titulo }: JanelaNoEcra) =>
  eGestorDePasswords(dono) || eGestorDePasswords(titulo);

export function criarOlhar(sistema: SistemaDoOlhar) {
  const ponteiroEm = (area: JocaScreenBounds | null) => {
    if (!area) return null;
    const ponto = sistema.ponteiro();
    const x = (ponto.x - area.x) / area.width;
    const y = (ponto.y - area.y) / area.height;
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
  };

  /** A window is pictured alone: only its own title, or its program, can give it away. */
  const olharJanela = async (sourceId: string): Promise<OlharDoEcra> => {
    const janelas = await sistema.janelas();
    if (janelas === null) {
      // Linux only shares windows, and only says their titles.
      if (sistema.platform !== "linux") return RECUSA;
      const nome = await sistema.nomeDaFonte(sourceId);
      if (nome === null || eGestorDePasswords(nome)) return RECUSA;
      return { tapar: [], ponteiro: null, proibido: false };
    }
    const janela = janelas.find(({ numero }) => sourceId.startsWith(`window:${numero}:`));
    if (!janela || eCofre(janela)) return RECUSA;
    return { tapar: [], ponteiro: ponteiroEm(janela.bounds), proibido: false };
  };

  const olharArea = async (area: JocaScreenBounds): Promise<OlharDoEcra> => {
    const janelas = await sistema.janelas();
    if (janelas === null) return RECUSA;
    const tapar: Array<ZonaDaImagem> = [];
    for (const { bounds, partes } of janelas.filter(eCofre)) {
      if (!bounds) return RECUSA;
      for (const lugar of partes ?? [bounds]) {
        const zona = noDesenho(lugar, area);
        if (zona) tapar.push(zona);
      }
    }
    return { tapar, ponteiro: ponteiroEm(area), proibido: false };
  };

  return async (sourceId: string, area: JocaScreenBounds | null): Promise<OlharDoEcra> => {
    try {
      return area === null ? await olharJanela(sourceId) : await olharArea(area);
    } catch {
      return RECUSA;
    }
  };
}

/** A process asked for the windows: it answers each question in a line with the same number. */
export interface Respondedor {
  readonly perguntar: (numero: number) => void;
  readonly fechar: () => void;
}

export type Arrancar = (ouvir: (linha: string) => void, perdido: () => void) => Respondedor;

type LinhaDeJanelas = [number, Array<[number, string, string, number, number, number, number]>];

/**
 * Windows read on demand: a call only takes the answer to its own question, so one made before it
 * is never taken for the screen as it is now. No answer in time, or an empty one, is «not known».
 */
export function criarLeituraAPedido(arrancar: Arrancar, prazoMs = 1_000) {
  let processo: Respondedor | null = null;
  let numero = 0;
  const aEspera = new Map<number, (janelas: ReadonlyArray<JanelaNoEcra> | null) => void>();
  const responder = (pergunta: number, janelas: ReadonlyArray<JanelaNoEcra> | null) => {
    aEspera.get(pergunta)?.(janelas);
    aEspera.delete(pergunta);
  };
  const desistir = () => {
    for (const pergunta of aEspera.keys()) responder(pergunta, null);
  };
  const ouvir = (linha: string) => {
    try {
      const [pergunta, lidas] = JSON.parse(linha) as LinhaDeJanelas;
      const janelas = lidas.map(([id, dono, titulo, x, y, width, height]) => ({
        numero: id,
        dono,
        titulo,
        bounds: { x, y, width, height },
      }));
      responder(pergunta, janelas.length === 0 ? null : janelas);
    } catch {
      // A line out of shape answers nothing: its question runs out of time.
    }
  };

  return {
    comecar: () => {
      if (processo !== null) return;
      const novo: Respondedor = arrancar(ouvir, () => {
        if (processo !== novo) return;
        processo = null;
        desistir();
      });
      processo = novo;
    },
    ler: (): Promise<ReadonlyArray<JanelaNoEcra> | null> =>
      new Promise((resolver) => {
        if (processo === null) return resolver(null);
        const pergunta = ++numero;
        const prazo = setTimeout(() => responder(pergunta, null), prazoMs);
        aEspera.set(pergunta, (janelas) => {
          clearTimeout(prazo);
          resolver(janelas);
        });
        processo.perguntar(pergunta);
      }),
    acabar: () => {
      const antigo = processo;
      processo = null;
      desistir();
      antigo?.fechar();
    },
  };
}

type EventoDosEcras = "display-added" | "display-removed" | "display-metrics-changed";

export interface EcrasQueAvisam {
  readonly on: (evento: EventoDosEcras, ouvinte: (...args: Array<unknown>) => void) => unknown;
  readonly off: (evento: EventoDosEcras, ouvinte: (...args: Array<unknown>) => void) => unknown;
}

/**
 * Calls `aoMudar` when a screen comes, goes, moves or changes scale, so every place read before is
 * stale. A work area alone changes with a taskbar or a dock, and moves nothing. Returns the way to
 * stop watching.
 */
export function vigiarEcras(ecras: EcrasQueAvisam, aoMudar: () => void): () => void {
  const mudaram = () => aoMudar();
  const mediram = (_evento: unknown, _ecra: unknown, mudancas: unknown) => {
    if (Array.isArray(mudancas) && mudancas.every((mudanca) => mudanca === "workArea")) return;
    aoMudar();
  };
  const medidas = mediram as (...args: Array<unknown>) => void;
  ecras.on("display-added", mudaram);
  ecras.on("display-removed", mudaram);
  ecras.on("display-metrics-changed", medidas);
  return () => {
    ecras.off("display-added", mudaram);
    ecras.off("display-removed", mudaram);
    ecras.off("display-metrics-changed", medidas);
  };
}
