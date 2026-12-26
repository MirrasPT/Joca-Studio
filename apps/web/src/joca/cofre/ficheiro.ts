// Joca Studio — escolher o ficheiro a importar e, quando dá, apagá-lo. Na app de computador quem lê e
// apaga é o processo principal; num browser só há «apagar» onde o próprio browser o deixa. O conteúdo
// fica em memória (base64) até o servidor o ler; nada o grava.
import { cofre } from "./ponte";

/** As the server's reader allows. */
const MAX_FICHEIRO = 4_000_000;

export interface FicheiroEscolhido {
  readonly nome: string;
  readonly content: string;
  /** Null: here nothing can delete it; the person does. */
  readonly apagar: (() => Promise<boolean>) | null;
}

type Escolha = FicheiroEscolhido | "grande" | null;

interface Manipulador {
  readonly getFile: () => Promise<File>;
  /** Not in every browser (`FileSystemHandle.remove` is experimental). */
  readonly remove?: () => Promise<void>;
}

const base64 = async (ficheiro: File) => {
  const bytes = new Uint8Array(await ficheiro.arrayBuffer());
  let binario = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binario);
};

const lido = async (ficheiro: File, apagar: FicheiroEscolhido["apagar"]): Promise<Escolha> =>
  ficheiro.size > MAX_FICHEIRO
    ? "grande"
    : { nome: ficheiro.name, content: await base64(ficheiro), apagar };

const pelaJanelaDoBrowser = () =>
  new Promise<Escolha>((resolve, reject) => {
    const campo = document.createElement("input");
    campo.type = "file";
    campo.accept = ".csv,text/csv";
    campo.addEventListener("cancel", () => resolve(null));
    campo.addEventListener("change", () => {
      const ficheiro = campo.files?.[0];
      if (ficheiro === undefined) resolve(null);
      else lido(ficheiro, null).then(resolve, reject);
    });
    campo.click();
  });

export async function escolherFicheiro(): Promise<Escolha> {
  const ponte = cofre();
  if (ponte?.chooseImportFile !== undefined && ponte.deleteImportFile !== undefined) {
    const apagarNoPrincipal = ponte.deleteImportFile;
    const escolha = await ponte.chooseImportFile();
    if (escolha.estado === "cancelado") return null;
    if (escolha.estado === "grande") return "grande";
    const { content, ficheiro, nome } = escolha;
    return {
      nome,
      content,
      apagar: async () => (await apagarNoPrincipal({ ficheiro })).apagado,
    };
  }
  const escolher = (
    window as unknown as {
      showOpenFilePicker?: (opcoes: unknown) => Promise<ReadonlyArray<Manipulador>>;
    }
  ).showOpenFilePicker;
  if (escolher === undefined) return pelaJanelaDoBrowser();
  let manipulador: Manipulador | undefined;
  try {
    [manipulador] = await escolher({
      types: [{ description: "CSV", accept: { "text/csv": [".csv"] } }],
    });
  } catch (erro) {
    // Closing the picker rejects with this name.
    if (erro instanceof DOMException && erro.name === "AbortError") return null;
    return pelaJanelaDoBrowser();
  }
  if (manipulador === undefined) return null;
  const { remove } = manipulador;
  return lido(
    await manipulador.getFile(),
    remove === undefined
      ? null
      : () =>
          remove.call(manipulador).then(
            () => true,
            () => false,
          ),
  );
}
