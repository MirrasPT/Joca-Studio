// Onde uma janela estava antes de o agente a mexer, tirá-la de minimizada ou maximizada e repô-la.
// Só no Windows. Nada aqui dá o foco a uma janela nem espera por um programa que não responde.
export interface Lugar {
  readonly janela: number;
  /** O Windows reaproveita os números das janelas: o processo diz se ainda é a mesma. */
  readonly processo: number;
  readonly estado: "normal" | "maximizada" | "minimizada";
  /** No ecrã, com as bordas: uma janela encostada a um lado não está na posição «normal» dela. */
  readonly x: number;
  readonly y: number;
  readonly largura: number;
  readonly altura: number;
  /** `WINDOWPLACEMENT`, como o Windows a deu. */
  readonly colocacao: Buffer;
}

export interface Arrumador {
  /** `null` quando a janela não se consegue ler: assim não se mexe nela. */
  readonly guardar: (janela: number) => Lugar | null;
  /** O tamanho de uma janela minimizada ou maximizada não se muda. */
  readonly soltar: (janela: number) => void;
  readonly existe: (lugar: Lugar) => boolean;
  readonly repor: (lugar: Lugar) => void;
}

const SW_SHOWMAXIMIZED = 3;
const SW_SHOWNOACTIVATE = 4;
const SW_SHOWMINNOACTIVE = 7;
const WPF_RESTORETOMAXIMIZED = 2;
const WPF_ASYNCWINDOWPLACEMENT = 4;
const SWP_NOZORDER = 0x4;
const SWP_NOACTIVATE = 0x10;
const SWP_ASYNCWINDOWPOS = 0x4000;
const COLOCACAO_BYTES = 44;

export async function carregarArrumadorDoWindows(): Promise<Arrumador> {
  const { DataType, load, open } = await import("ffi-rs");
  const library = "joca-arrumar-user32";
  open({ library, path: "user32.dll" });
  const chamar = <T>(
    funcName: string,
    retType: (typeof DataType)[keyof typeof DataType],
    paramsType: Array<(typeof DataType)[keyof typeof DataType]>,
    paramsValue: Array<unknown>,
  ): T => load({ library, funcName, retType, paramsType, paramsValue }) as T;
  const perguntar = (funcName: string, janela: number) =>
    chamar<boolean>(funcName, DataType.Boolean, [DataType.BigInt], [BigInt(janela)]);
  const processoDe = (janela: number) => {
    const processo = Buffer.alloc(4);
    chamar(
      "GetWindowThreadProcessId",
      DataType.I32,
      [DataType.BigInt, DataType.U8Array],
      [BigInt(janela), processo],
    );
    return processo.readUInt32LE(0);
  };
  const lerColocacao = (janela: number) => {
    const colocacao = Buffer.alloc(COLOCACAO_BYTES);
    colocacao.writeUInt32LE(COLOCACAO_BYTES, 0);
    const lida = chamar<boolean>(
      "GetWindowPlacement",
      DataType.Boolean,
      [DataType.BigInt, DataType.U8Array],
      [BigInt(janela), colocacao],
    );
    return lida ? colocacao : null;
  };
  /** Pede ao programa para se mostrar assim, sem esperar por ele. */
  const colocar = (janela: number, colocacao: Buffer, mostrar: number) => {
    const pedida = Buffer.from(colocacao);
    const flags = mostrar === SW_SHOWNOACTIVATE ? 0 : pedida.readUInt32LE(4);
    pedida.writeUInt32LE((flags & WPF_RESTORETOMAXIMIZED) | WPF_ASYNCWINDOWPLACEMENT, 4);
    pedida.writeUInt32LE(mostrar, 8);
    chamar(
      "SetWindowPlacement",
      DataType.Boolean,
      [DataType.BigInt, DataType.U8Array],
      [BigInt(janela), pedida],
    );
  };
  const existe = ({ janela, processo }: Lugar) =>
    perguntar("IsWindow", janela) && processoDe(janela) === processo;

  return {
    existe,
    guardar: (janela) => {
      if (!perguntar("IsWindow", janela)) return null;
      const colocacao = lerColocacao(janela);
      const retangulo = Buffer.alloc(16);
      const lido = chamar<boolean>(
        "GetWindowRect",
        DataType.Boolean,
        [DataType.BigInt, DataType.U8Array],
        [BigInt(janela), retangulo],
      );
      if (colocacao === null || !lido) return null;
      const x = retangulo.readInt32LE(0);
      const y = retangulo.readInt32LE(4);
      return {
        janela,
        processo: processoDe(janela),
        estado: perguntar("IsIconic", janela)
          ? "minimizada"
          : perguntar("IsZoomed", janela)
            ? "maximizada"
            : "normal",
        x,
        y,
        largura: retangulo.readInt32LE(8) - x,
        altura: retangulo.readInt32LE(12) - y,
        colocacao,
      };
    },
    soltar: (janela) => {
      if (!perguntar("IsIconic", janela) && !perguntar("IsZoomed", janela)) return;
      const colocacao = lerColocacao(janela);
      if (colocacao !== null) colocar(janela, colocacao, SW_SHOWNOACTIVATE);
    },
    repor: (lugar) => {
      if (!existe(lugar)) return;
      const { janela, estado, colocacao } = lugar;
      if (estado === "maximizada") return colocar(janela, colocacao, SW_SHOWMAXIMIZED);
      if (estado === "minimizada") return colocar(janela, colocacao, SW_SHOWMINNOACTIVE);
      colocar(janela, colocacao, SW_SHOWNOACTIVATE);
      // Duas vezes: entre monitores com escalas diferentes o programa muda o próprio tamanho.
      for (let vez = 0; vez < 2; vez++) {
        chamar(
          "SetWindowPos",
          DataType.Boolean,
          [
            DataType.BigInt,
            DataType.BigInt,
            DataType.I32,
            DataType.I32,
            DataType.I32,
            DataType.I32,
            DataType.U32,
          ],
          [
            BigInt(janela),
            0n,
            lugar.x,
            lugar.y,
            lugar.largura,
            lugar.altura,
            SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
          ],
        );
      }
    },
  };
}
