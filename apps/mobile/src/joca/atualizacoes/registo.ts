// Joca Studio (ATUALIZAR): registo das atualizações do telemóvel, uma linha por passo, visível no Acerca.
// Fica em `Paths.document/joca-atualizacoes.log` (sobrevive a atualizar a app) e nunca leva credenciais.
import { File, Paths } from "expo-file-system";

export const MAX_LINHAS = 200;

/** Junta a linha ao fim e guarda só as últimas `max`. */
export function acrescentarLinha(texto: string, linha: string, max = MAX_LINHAS): string {
  const linhas = texto.split("\n").filter((l) => l !== "");
  linhas.push(linha.replace(/[\r\n]+/g, " "));
  return `${linhas.slice(-Math.max(1, max)).join("\n")}\n`;
}

const ficheiro = () => new File(Paths.document, "joca-atualizacoes.log");

// As escritas ficam em fila para duas linhas seguidas não se pisarem.
let fila: Promise<void> = Promise.resolve();

/** Nunca lança: um registo que falha não pode parar a atualização. */
export function registar(linha: string): Promise<void> {
  const carimbo = new Date().toISOString().slice(0, 19).replace("T", " ");
  fila = fila.then(async () => {
    try {
      const f = ficheiro();
      const atual = f.exists ? await f.text() : "";
      await f.write(acrescentarLinha(atual, `${carimbo} ${linha}`));
    } catch (erro) {
      console.warn("[joca-atualizacoes] registo", erro);
    }
  });
  return fila;
}

/** As linhas do registo, da mais antiga para a mais recente; vazio se não houver ou não se ler. */
export async function lerRegisto(): Promise<ReadonlyArray<string>> {
  await fila;
  try {
    const f = ficheiro();
    return f.exists ? (await f.text()).split("\n").filter((l) => l !== "") : [];
  } catch (erro) {
    console.warn("[joca-atualizacoes] registo", erro);
    return [];
  }
}
