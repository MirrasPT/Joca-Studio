// JOCA: TAREFAS — whether a call to the task service hides another method from the one it says.

/** `%5F` is `_`, as the service reads it. */
const descodificar = (texto: string) =>
  texto.replace(/%[0-9a-fA-F]{2}/g, (escape) =>
    String.fromCharCode(Number.parseInt(escape.slice(1), 16)),
  );

/** `_method`, `X-HTTP-Method-Override` and the like: what some services obey over the real method. */
const TROCA =
  /^(?:[_$]+(?:x[_-]?)?(?:http[_-]?)?method(?:[_-]?override)?|(?:x[_-]?)?(?:http[_-]?)?method[_-]?override|x[_-]?http[_-]?method)_*$/i;

/** A name as PHP reads it too: cut at NUL, `.`, space and `[` as `_`, and `x[]` as `x`. */
const trocaONome = (nome: string) => {
  const dito = nome.split("\0")[0]!.trimStart();
  return [dito.split("[")[0]!, dito.replace(/[ .[]/g, "_").replace(/\]/g, "")].some((n) =>
    TROCA.test(n),
  );
};

const FUNDO_MAX = 32;

const noCorpo = (valor: unknown, fundo: number): boolean => {
  if (typeof valor !== "object" || valor === null) return false;
  // Deeper than any real body: not read, so not sent.
  if (fundo > FUNDO_MAX) return true;
  return Object.entries(valor).some(
    ([nome, dentro]) => trocaONome(nome) || noCorpo(dentro, fundo + 1),
  );
};

/** Whether the address or the body asks the service to treat the call as another method. */
export const trocaDeMetodo = (caminho: string, corpo: unknown): boolean => {
  const onde = caminho.indexOf("?");
  const nomes = onde === -1 ? [] : caminho.slice(onde + 1).split("&");
  return (
    nomes.some((par) => trocaONome(descodificar(par.split("=")[0]!.replaceAll("+", " ")))) ||
    noCorpo(corpo, 0)
  );
};
