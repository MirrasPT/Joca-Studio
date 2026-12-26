/**
 * The only wildcards that are followed: `*` and `?`, in one part of the path. Shells close a `[` in
 * different places and each has its own `**`, so a path with any other is asked about.
 */
const OUTROS = /[[\]{}\\]|\*\*/u;
const TEM = /[*?]/u;

/** Whether it means more than its letters to a shell or to a tool that finds files. */
export const temCuringa = (texto: string): boolean => TEM.test(texto) || OUTROS.test(texto);

export const curingaSimples = (caminho: string): boolean =>
  !OUTROS.test(caminho) && caminho.split("/").filter((parte) => TEM.test(parte)).length <= 1;

const plano = (texto: string) => texto.normalize("NFC").toLowerCase();
const SO_ASCII = /^[ -~]*$/u;

/**
 * Whether `n` fits `padrao`, letter by letter, where `*` and `?` mean something and every other sign
 * is itself. One walk that only ever goes back to the last `*`, so no pattern makes it long.
 */
const serveExato = (padrao: string, n: string): boolean => {
  const p = padrao.replace(/\*{2,}/gu, "*");
  // More letters than the name has can never fit, however long the pattern is.
  if (p.length > 2 * n.length + 1) return false;
  let [i, j, estrela, ate] = [0, 0, -1, 0];
  while (i < n.length) {
    if (p[j] === "*") {
      estrela = j;
      ate = i;
      j += 1;
    } else if (j < p.length && (p[j] === "?" || p[j] === n[i])) {
      i += 1;
      j += 1;
    } else if (estrela !== -1) {
      j = estrela + 1;
      ate += 1;
      i = ate;
    } else return false;
  }
  while (p[j] === "*") j += 1;
  return j === p.length;
};

/**
 * The same for the name of a file, finding more than a shell would and never less: capitals count
 * as small letters, and in a name with accents, which some take for two signs, `?` is any number.
 */
export const serveCuringa = (padrao: string, nome: string): boolean =>
  serveExato(plano(SO_ASCII.test(nome) ? padrao : padrao.replaceAll("?", "*")), plano(nome));
