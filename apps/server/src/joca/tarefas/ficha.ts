// JOCA: TAREFAS — the token never reaches the model, however the service writes it back. Pure.

/** `\/`, `A` and `%41` each stand for one character. */
const ESCAPE = /\\u[0-9a-fA-F]{4}|\\["\\/bfnrt]|%[0-9a-fA-F]{2}/g;

const lerEscape = (escape: string) => {
  if (escape[0] === "%") return String.fromCharCode(Number.parseInt(escape.slice(1), 16));
  const letra = escape[1]!;
  if (letra === "u") return String.fromCharCode(Number.parseInt(escape.slice(2), 16));
  return "bfnrt".includes(letra) ? " " : letra;
};

/** One layer of escapes undone, with where each character of the result began. */
const desfazer = (texto: string) => {
  let lido = "";
  const inicios: Array<number> = [];
  let feito = 0;
  const copiar = (ate: number) => {
    for (let i = feito; i < ate; i++) inicios.push(i);
    lido += texto.slice(feito, ate);
  };
  for (const { 0: escape, index } of texto.matchAll(ESCAPE)) {
    copiar(index);
    inicios.push(index);
    lido += lerEscape(escape);
    feito = index + escape.length;
  }
  copiar(texto.length);
  inicios.push(texto.length);
  return { lido, inicios };
};

/** The base64 characters made of the token alone, for each place it may start in what was encoded. */
const emBase64 = (ficha: string) =>
  [0, 1, 2].flatMap((antes) => {
    const meio = Buffer.from(`${"\0".repeat(antes)}${ficha}`)
      .toString("base64")
      .slice(Math.ceil((antes * 4) / 3), Math.floor(((antes + ficha.length) * 4) / 3));
    // Too short a piece is found by chance.
    return meio.length < 8 ? [] : [meio, meio.replaceAll("+", "-").replaceAll("/", "_")];
  });

const DE_BASE64 = /[A-Za-z0-9+/=_-]/;
/** How many layers of escapes are undone: an address inside JSON inside JSON is three. */
const CAMADAS = 4;

/**
 * `texto` with `[ficha]` for the token: as it is (after `Bearer` too), escaped as in JSON or in an
 * address, or in base64, where the whole run that holds it goes.
 */
export const semFicha = (texto: string, ficha: string): string => {
  const formas = [
    { agulha: ficha, emBloco: false },
    ...emBase64(ficha).map((agulha) => ({ agulha, emBloco: true })),
  ];
  const trocos: Array<readonly [number, number]> = [];
  let atual = texto;
  let origem = (i: number) => i;
  for (let camada = 0; camada < CAMADAS; camada++) {
    for (const { agulha, emBloco } of formas) {
      for (let i = atual.indexOf(agulha); i !== -1; i = atual.indexOf(agulha, i + 1)) {
        let de = i;
        let ate = i + agulha.length;
        if (emBloco) {
          while (de > 0 && DE_BASE64.test(atual[de - 1]!)) de--;
          while (ate < atual.length && DE_BASE64.test(atual[ate]!)) ate++;
          i = ate - 1;
        }
        trocos.push([origem(de), origem(ate)]);
      }
    }
    const { lido, inicios } = desfazer(atual);
    if (lido === atual) break;
    const antes = origem;
    origem = (i) => antes(inicios[i]!);
    atual = lido;
  }
  if (trocos.length === 0) return texto;
  let limpo = "";
  let feito = 0;
  for (const [de, ate] of trocos.sort((a, b) => a[0] - b[0])) {
    if (ate <= feito) continue;
    if (de >= feito) limpo += `${texto.slice(feito, de)}[ficha]`;
    feito = ate;
  }
  return limpo + texto.slice(feito);
};
