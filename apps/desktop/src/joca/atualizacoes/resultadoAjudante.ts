// Joca Studio — ATUALIZAR: o que o ajudante do Mac (`ajudanteMac.ts`) deixou em `registo.tsv`, para a
// app o dizer quando volta a abrir na mesma versão.

/**
 * A última linha do registo, quando é o ajudante a dizer que não instalou esta versão nesta tentativa.
 * `razao` é uma frase que o ecrã traduz e só existe quando há algo para a pessoa resolver.
 */
export function falhaDoAjudante(
  registo: string,
  tentativa: { readonly de: string; readonly para: string; readonly desde: number },
): { readonly razao?: string } | null {
  const [quando = "", linha = ""] = registo.trimEnd().split("\n").at(-1)?.split("\t") ?? [];
  // O `date` do ajudante é a hora local, sem milissegundos.
  if (!(Date.parse(quando.replace(" ", "T")) >= tentativa.desde - 1000)) return null;
  const falhou = `falhou v${tentativa.para} de=v${tentativa.de} atualizador: `;
  if (!linha.startsWith(falhou)) return null;
  return linha.startsWith(`${falhou}a cópia dos dados falhou`)
    ? { razao: "Could not back up your data before updating; nothing was installed." }
    : {};
}
