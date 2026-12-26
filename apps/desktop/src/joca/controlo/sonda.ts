// Se o dono está a usar uma das janelas onde o agente trabalha. Só no Windows: o último toque no
// rato ou no teclado, a janela da frente e a que está por baixo do cursor. A entrega por trás
// (PostMessage e UIA) não conta como toque, por isso o que se vê é a pessoa.
export interface LeituraDoEcra {
  readonly ultimoToque: () => number;
  readonly janelaDaFrente: () => bigint;
  readonly janelaSobOCursor: () => bigint;
  /** O retângulo da janela, para comparar; `null` quando já não está à vista. */
  readonly lugarDaJanela: (janela: number) => string | null;
}

export function criarSonda(leitura: LeituraDoEcra): (janelas: ReadonlyArray<number>) => boolean {
  let ultimo: number | undefined;
  return (janelas) => {
    const agora = leitura.ultimoToque();
    const tocou = ultimo !== undefined && agora !== ultimo;
    ultimo = agora;
    if (!tocou || janelas.length === 0) return false;
    const alvos = new Set(janelas.map((janela) => BigInt(janela)));
    return alvos.has(leitura.janelaDaFrente()) || alvos.has(leitura.janelaSobOCursor());
  };
}

/** `GetAncestor`: a janela de topo de quem estiver por baixo do ponto. */
const GA_ROOT = 2;

export async function carregarLeituraDoWindows(): Promise<LeituraDoEcra> {
  const { DataType, load, open } = await import("ffi-rs");
  const library = "joca-controlo-user32";
  open({ library, path: "user32.dll" });
  const chamar = <T>(
    funcName: string,
    retType: (typeof DataType)[keyof typeof DataType],
    paramsType: Array<(typeof DataType)[keyof typeof DataType]>,
    paramsValue: Array<unknown>,
  ): T => load({ library, funcName, retType, paramsType, paramsValue }) as T;

  return {
    ultimoToque: () => {
      // LASTINPUTINFO: o tamanho e o instante, dois inteiros de 32 bits.
      const info = Buffer.alloc(8);
      info.writeUInt32LE(8, 0);
      chamar("GetLastInputInfo", DataType.Boolean, [DataType.U8Array], [info]);
      return info.readUInt32LE(4);
    },
    janelaDaFrente: () => chamar<bigint>("GetForegroundWindow", DataType.BigInt, [], []),
    janelaSobOCursor: () => {
      const ponto = Buffer.alloc(8);
      chamar("GetCursorPos", DataType.Boolean, [DataType.U8Array], [ponto]);
      // `WindowFromPoint` recebe o POINT inteiro num registo de 64 bits.
      const janela = chamar<bigint>(
        "WindowFromPoint",
        DataType.BigInt,
        [DataType.BigInt],
        [ponto.readBigInt64LE(0)],
      );
      return chamar<bigint>(
        "GetAncestor",
        DataType.BigInt,
        [DataType.BigInt, DataType.U32],
        [janela, GA_ROOT],
      );
    },
    lugarDaJanela: (janela) => {
      const hwnd = BigInt(janela);
      const perguntar = (nome: string) =>
        chamar<boolean>(nome, DataType.Boolean, [DataType.BigInt], [hwnd]);
      // `IsWindowVisible` é falso para uma janela que já não existe.
      if (!perguntar("IsWindowVisible") || perguntar("IsIconic")) return null;
      const retangulo = Buffer.alloc(16);
      const lido = chamar<boolean>(
        "GetWindowRect",
        DataType.Boolean,
        [DataType.BigInt, DataType.U8Array],
        [hwnd, retangulo],
      );
      return lido ? retangulo.toString("hex") : null;
    },
  };
}
