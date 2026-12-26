// JOCA: VOZ-LIVE — what `partilha` asks of the computer: which windows are on screen, with their
// programs and places.
// oxlint-disable effecttsgo/node-builtin-import -- the program's file name, from its path
import * as NodePath from "node:path";

import * as Electron from "electron";

import { loadWindowsForegroundApi } from "../../electron/WindowsForeground.ts";
import {
  criarLeituraAPedido,
  porEcra,
  type JanelaNoEcra,
  type SistemaDoOlhar,
} from "./partilha.ts";
import { arrancarNoMac } from "./partilhaMac.ts";

const GW_HWNDNEXT = 2;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DWMWA_CLOAKED = 14;

/** Lists the visible top windows, front to back, without taking any picture. */
async function carregarListaDoWindows(): Promise<() => ReadonlyArray<JanelaNoEcra> | null> {
  const api = await loadWindowsForegroundApi();
  const { DataType, load, open } = await import("ffi-rs");
  open({ library: "joca-partilha-user32", path: "user32.dll" });
  open({ library: "joca-partilha-dwmapi", path: "dwmapi.dll" });
  const chamar = <T>(
    library: "user32" | "dwmapi",
    funcName: string,
    retType: (typeof DataType)[keyof typeof DataType],
    paramsType: Array<(typeof DataType)[keyof typeof DataType]>,
    paramsValue: Array<unknown>,
  ): T =>
    load({ library: `joca-partilha-${library}`, funcName, retType, paramsType, paramsValue }) as T;
  const perguntar = (funcName: string, janela: bigint) =>
    chamar<boolean>("user32", funcName, DataType.Boolean, [DataType.BigInt], [janela]);
  const doDwm = (janela: bigint, atributo: number, resposta: Buffer) =>
    chamar<number>(
      "dwmapi",
      "DwmGetWindowAttribute",
      DataType.I32,
      [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32],
      [janela, atributo, resposta, resposta.byteLength],
    ) === 0;
  const programas = new Map<number, string>();
  const programaDe = (janela: bigint) => {
    const { processId } = api.getWindowThreadAndProcessId(janela);
    const conhecido = programas.get(processId);
    if (conhecido !== undefined) return conhecido;
    const nome = NodePath.win32.basename(api.getProcessImagePath(processId)).replace(/\.exe$/i, "");
    programas.set(processId, nome);
    return nome;
  };
  // `GetWindowRect` counts the invisible resize border, which the picture does not have.
  const lugarDe = (janela: bigint) => {
    const rect = Buffer.alloc(16);
    const lido = doDwm(janela, DWMWA_EXTENDED_FRAME_BOUNDS, rect)
      ? {
          x: rect.readInt32LE(0),
          y: rect.readInt32LE(4),
          width: rect.readInt32LE(8) - rect.readInt32LE(0),
          height: rect.readInt32LE(12) - rect.readInt32LE(4),
        }
      : api.getWindowRect(janela);
    return lido;
  };

  return () => {
    const ecras = Electron.screen.getAllDisplays().map(({ bounds }) => ({
      dip: bounds,
      pixeis: Electron.screen.dipToScreenRect(null, bounds),
    }));
    const lista: Array<JanelaNoEcra> = [];
    let janela = chamar<bigint>("user32", "GetTopWindow", DataType.BigInt, [DataType.BigInt], [0n]);
    // Bounded: the order can change while it is being walked.
    for (let vez = 0; janela !== 0n && vez < 2_000; vez += 1) {
      const escondida = Buffer.alloc(4);
      // A window on another virtual desktop is "visible" but cloaked: it is not in the picture.
      if (
        perguntar("IsWindowVisible", janela) &&
        !perguntar("IsIconic", janela) &&
        !(doDwm(janela, DWMWA_CLOAKED, escondida) && escondida.readUInt32LE(0) !== 0)
      ) {
        const lugar = lugarDe(janela);
        lista.push({
          numero: Number(janela),
          dono: programaDe(janela),
          titulo: api.getWindowText(janela),
          bounds: lugar ? Electron.screen.screenToDipRect(null, lugar) : null,
          ...(lugar ? { partes: porEcra(lugar, ecras) } : {}),
        });
      }
      janela = chamar<bigint>(
        "user32",
        "GetWindow",
        DataType.BigInt,
        [DataType.BigInt, DataType.U32],
        [janela, GW_HWNDNEXT],
      );
    }
    // There is always some window: an empty list means the system did not answer.
    return lista.length === 0 ? null : lista;
  };
}

export function criarSistemaDoOlhar(platform: NodeJS.Platform) {
  const doMac = criarLeituraAPedido(arrancarNoMac);
  let doWindows: ReturnType<typeof carregarListaDoWindows> | null = null;

  const comecar = () => {
    if (platform === "darwin") doMac.comecar();
  };

  const acabar = () => {
    // The program names are cached by process number, which Windows gives again later.
    doWindows = null;
    doMac.acabar();
  };

  const sistema: SistemaDoOlhar = {
    platform,
    janelas: async () => {
      if (platform === "darwin") return doMac.ler();
      if (platform !== "win32") return null;
      // A load that failed is tried again at the next look, not remembered.
      doWindows ??= carregarListaDoWindows().catch((erro: unknown) => {
        doWindows = null;
        throw erro;
      });
      return (await doWindows)();
    },
    nomeDaFonte: async (sourceId) => {
      const fontes = await Electron.desktopCapturer.getSources({
        types: ["window"],
        thumbnailSize: { width: 0, height: 0 },
        fetchWindowIcons: false,
      });
      return fontes.find(({ id }) => id === sourceId)?.name ?? null;
    },
    ponteiro: () => Electron.screen.getCursorScreenPoint(),
  };

  return { sistema, comecar, acabar };
}
