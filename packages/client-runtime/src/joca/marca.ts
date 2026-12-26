// Joca Studio's words over T3's in interface strings: the name, and «chat» for a «thread». For desktop
// native messages, loaded catalogs and the phrase dictionaries of web and mobile; never for what a person
// or a model wrote. «the original T3 Code» is the other product and stays, and so does the licence credit.
// No «T3» string literals here: the mobile build rewrites those.
const NAME =
  /\bJoca Studio T3\b|(?<!original )\bT3(?:[ -]Code)?\b(?! original| Code original| Connect| Chat| Tools)/g;
// A word on its own, so paths, ids and flags («thread-safe», «thread=») stay.
const THREAD = /(?<![\w./\\:$#@-])([Tt])hread(s?)(?![\w/\\=(-]|[.:]\w)/g;

export const jocaTextoDaMarca = (texto: string): string =>
  texto
    .replace(/T3 Tools’/g, "Joca Studio’s")
    .replace(/T3 Tools(?! Inc)/g, "Joca Studio")
    .replace(NAME, "Joca Studio")
    .replace(THREAD, (_, t: string, s: string) => `${t === "t" ? "c" : "C"}hat${s}`);

const emCada = (valor: object, trocar: (chave: string, v: unknown) => unknown) =>
  Object.fromEntries(Object.entries(valor).map(([chave, v]) => [chave, trocar(chave, v)]));

/**
 * The same swap over a translation catalog, whose entries are strings or nested GT trees. Only text
 * changes: variable names (`["threads"]`, a plural's `["threads", "plural", …]`) and element types stay.
 */
export function jocaCatalogoDaMarca(
  valor: unknown,
  trocar: (texto: string) => string = jocaTextoDaMarca,
): unknown {
  const trocarEm = (dentro: unknown) => jocaCatalogoDaMarca(dentro, trocar);
  if (typeof valor === "string") return trocar(valor);
  if (Array.isArray(valor)) {
    if (valor.length === 1 && typeof valor[0] === "string") return valor;
    if (valor.length === 3 && /^(plural|select|selectordinal)$/.test(String(valor[1]))) {
      return [valor[0], valor[1], trocarEm(valor[2])];
    }
    return valor.map(trocarEm);
  }
  if (valor === null || typeof valor !== "object") return valor;
  // An element of a `<T>` tree has `t` or `i`; anything else is a map of entries or of branches.
  if (!("t" in valor) && !("i" in valor)) {
    return emCada(valor, (_, v) => trocarEm(v));
  }
  return emCada(valor, (chave, v) =>
    chave === "c"
      ? trocarEm(v)
      : chave === "d" && v !== null && typeof v === "object"
        ? emCada(v, (dado, x) => (dado === "t" ? x : trocarEm(x)))
        : v,
  );
}
