// JOCA: ROT — os votos 👍/👎 do resumo da manhã, resumidos numa entrada da memória do dono.
import type { Voto } from "./ficheiros.ts";

// oxlint-disable-next-line t3code/no-em-dash-copy -- the contract fixes this prefix of a memory entry, not UI copy.
export const PREFIXO_PREFERENCIAS = "Resumo da manhã —";
const MAXIMO_DE_VOTOS = 30;
const MAXIMO_DA_ENTRADA = 400;

/** Replaces the owner's earlier vote on the same text; `null` takes it back. Newest first. */
export const juntarVoto = (
  votos: ReadonlyArray<Voto>,
  novo: Omit<Voto, "voto"> & { readonly voto: Voto["voto"] | null },
): ReadonlyArray<Voto> => {
  const outros = votos.filter((voto) => voto.texto !== novo.texto);
  const juntos = novo.voto === null ? outros : [{ ...novo, voto: novo.voto }, ...outros];
  return juntos.slice(0, MAXIMO_DE_VOTOS);
};

const limpar = (texto: string) => texto.replace(/§/g, "").replace(/\s+/g, " ").trim();

/** "" when there is nothing to remember. */
export const entradaDePreferencias = (votos: ReadonlyArray<Voto>): string => {
  const ordenados = votos.toSorted((a, b) => b.em.localeCompare(a.em));
  const interessa: Array<string> = [];
  const naoInteressa: Array<string> = [];
  const montar = () =>
    [
      PREFIXO_PREFERENCIAS,
      interessa.length > 0 ? ` interessa: ${interessa.join("; ")}` : "",
      interessa.length > 0 && naoInteressa.length > 0 ? ";" : "",
      naoInteressa.length > 0 ? ` não interessa: ${naoInteressa.join("; ")}` : "",
    ].join("");
  for (const voto of ordenados) {
    const texto = limpar(voto.texto).slice(0, 80);
    if (texto.length === 0) continue;
    (voto.voto === "up" ? interessa : naoInteressa).push(texto);
    if (montar().length > MAXIMO_DA_ENTRADA) {
      (voto.voto === "up" ? interessa : naoInteressa).pop();
      break;
    }
  }
  return interessa.length + naoInteressa.length === 0 ? "" : montar();
};
