/**
 * Whether the values of a PowerShell command are only looked at. A method can do anything
 * (`(gi x).Delete()`, `$_.Kill()`), so only those known to answer a question count as reading,
 * wherever the call is written; and a field given a value changes the thing it is a field of. Pure.
 */

/** Of a text, a number or a date. */
const METODO_QUE_SO_LE =
  /^(?:to(?:string|lower|upper|lowerinvariant|upperinvariant|chararray|shortdatestring|shorttimestring|localtime|universaltime)|trim(?:start|end)?|split|substring|(?:last)?indexof|startswith|endswith|contains(?:key)?|padleft|padright|equals|compareto|gettype|add(?:days|hours|minutes|seconds|months|years))$/iu;
/** `[Tipo]::Metodo()`: types that only work out values, and the few methods of others. */
const TIPO_QUE_SO_CALCULA =
  /^(?:math|string|char|u?int(?:16|32|64)?|long|double|single|float|decimal|bool(?:ean)?|datetime(?:offset)?|timespan|guid|version|convert|regex|(?:text\.)?regularexpressions\.regex)$/iu;
const DE_TIPO =
  /^(?:(?:io\.)?path::(?:combine|join|get(?:filename|filenamewithoutextension|extension|directoryname|fullpath|relativepath|pathroot|temppath)|ispathrooted|hasextension|changeextension)|environment::getfolderpath)$/iu;
/** A file has a `Replace` as well, that writes over another; a text of a field has not. */
const DA_FICHEIROS =
  /(?<![\w-])(?:gi|gci|ls|dir|get-item|get-childitem|new-object|resolve-path)(?![\w-])|\bfile(?:system)?info\b/iu;
/** `gci | % Name` asks each one for that; any other name may be of a method. */
const CAMPO_QUE_SO_LE =
  /^(?:(?:full|base|directory|process|display|host|user|service)?name|length|count|id|path|extension|directory|parent|root|exists|mode|attributes|(?:last(?:write|access)|creation|start)time(?:utc)?|creationdate|value|values|key|keys|line|linenumber|filename|pattern|matches|groups|commandline|processid|parentprocessid|status|starttype|version|source|definition|description|title|text|content|year|month|day|hour|minute|second|cpu|ws|workingset64|handles|localport|remoteport|localaddress|remoteaddress|owningprocess|state|message|exception|sum|average|minimum|maximum)$/iu;

const NOME = "(?:\\w+|§)";
const CHAMA = new RegExp(
  `(\\??\\.|::)\\s*(${NOME}|\\$\\{?\\w+\\}?)\\s*(?:\\[[^\\]]*\\])?\\(`,
  "gu",
);
/** `$_.Name = 'a'`, `(gi x).IsReadOnly += 1`, `[Console]::Title = 'a'`. */
const DA_VALOR = new RegExp(
  `(?:\\$\\{?[\\w:?^]+\\}?|[)\\]}])(?:\\[[^\\]]*\\])*(?:(?:\\??\\.|::)\\s*${NOME}(?:\\[[^\\]]*\\])*)+\\s*(?:(?:[-+*/%]|\\?\\?)?=(?!=)|\\+\\+|--(?!\\w))`,
  "u",
);
const CONTA_ANTES = /(?:\+\+|--)\s*\$\{?[\w:]+\}?(?:\.|::)/u;
const PARA_CADA =
  /\|\s*(?:%|foreach(?:-object)?)\s+(?!\{|-(?:b|p|e|i|t|a)\w*\s)(?:-m\w*[\s:]+)?(\S+)/giu;

/** Without its texts and comments, `§` where a text is the name of something; and apart, the code in them. */
const semTextos = (escrito: string): ReadonlyArray<string> => {
  const outros: Array<string> = [];
  let limpo = "";
  const nome = () => (/(?:\.|::)\s*$/u.test(limpo) ? "§" : "''");
  for (let i = 0; i < escrito.length; i += 1) {
    const char = escrito[i]!;
    if (char === "`") {
      i += 1;
      limpo += /\s/u.test(escrito[i] ?? " ") ? " " : escrito[i]!;
    } else if (char === "@" && /^@(["'])\r?\n/u.test(escrito.slice(i, i + 4))) {
      const fecho = `\n${escrito[i + 1]!}@`;
      const ate = escrito.indexOf(fecho, i + 2);
      if (escrito[i + 1] === '"') outros.push(...codigoEm(escrito.slice(i + 2, ate)));
      limpo += nome();
      i = ate === -1 ? escrito.length : ate + 2;
    } else if (char === "'") {
      let ate = escrito.indexOf("'", i + 1);
      while (ate !== -1 && escrito[ate + 1] === "'") ate = escrito.indexOf("'", ate + 2);
      limpo += nome();
      i = ate === -1 ? escrito.length : ate;
    } else if (char === '"') {
      const inicio = i + 1;
      let nivel = 0;
      for (i = inicio; i < escrito.length; i += 1) {
        const dentro = escrito[i]!;
        if (dentro === "`") i += 1;
        else if (dentro === "$" && escrito[i + 1] === "(") {
          nivel += 1;
          i += 1;
        } else if (nivel > 0 && dentro === "(") nivel += 1;
        else if (nivel > 0 && dentro === ")") nivel -= 1;
        else if (dentro === '"' && nivel === 0) {
          if (escrito[i + 1] !== '"') break;
          i += 1;
        }
      }
      outros.push(...codigoEm(escrito.slice(inicio, i)));
      limpo += nome();
    } else if (char === "<" && escrito[i + 1] === "#") {
      const ate = escrito.indexOf("#>", i + 2);
      i = ate === -1 ? escrito.length : ate + 1;
    } else if (char === "#" && /(?:^|[\s;({|])$/u.test(limpo)) {
      const ate = escrito.indexOf("\n", i);
      i = ate === -1 ? escrito.length : ate - 1;
    } else limpo += char;
  }
  return [limpo, ...outros];
};

/** The `$(…)` inside a text in double quotes, each cleaned the same way. */
const codigoEm = (texto: string): ReadonlyArray<string> => {
  const achados: Array<string> = [];
  for (let i = texto.indexOf("$("); i !== -1; i = texto.indexOf("$(", i)) {
    let nivel = 1;
    let fim = i + 2;
    for (; fim < texto.length && nivel > 0; fim += 1) {
      if (texto[fim] === "(") nivel += 1;
      else if (texto[fim] === ")") nivel -= 1;
    }
    achados.push(...semTextos(texto.slice(i + 2, nivel === 0 ? fim - 1 : fim)));
    i = fim;
  }
  return achados;
};

const chamadaSoLe = (limpo: string, achado: RegExpMatchArray, daFicheiros: boolean): boolean => {
  const [, ligacao, nome] = achado;
  if (nome === "§" || nome!.startsWith("$")) return false;
  const antes = limpo.slice(0, achado.index);
  if (ligacao === "::") {
    const tipo = /\[([\w.]+)\]\s*$/u.exec(antes)?.[1]?.replace(/^system\./iu, "") ?? "";
    return TIPO_QUE_SO_CALCULA.test(tipo) || DE_TIPO.test(`${tipo}::${nome}`);
  }
  if (/^replace$/iu.test(nome!)) {
    // `$_.Name.Replace(…)` is of a text; `$_.Replace(…)` is of whatever `$_` is.
    const campo = /(?:\.\s*(\w+)|'')\s*$/u.exec(antes.replace(/\([^()]*\)\s*$/u, ""));
    return (
      !daFicheiros ||
      (campo !== null &&
        (campo[1] === undefined ||
          CAMPO_QUE_SO_LE.test(campo[1]) ||
          METODO_QUE_SO_LE.test(campo[1])))
    );
  }
  return METODO_QUE_SO_LE.test(nome!);
};

export const soLeValores = (comando: string): boolean => {
  const partes = semTextos(comando);
  const daFicheiros = DA_FICHEIROS.test(comando);
  return partes.every(
    (limpo) =>
      !DA_VALOR.test(limpo) &&
      !CONTA_ANTES.test(limpo) &&
      // `$x.(…)`, and `. (…)` that runs a file.
      !/(?:\.|::)\s*\(/u.test(limpo) &&
      [...limpo.matchAll(CHAMA)].every((achado) => chamadaSoLe(limpo, achado, daFicheiros)) &&
      [...limpo.matchAll(PARA_CADA)].every(([, nome]) => {
        const so = nome!.replace(/[)};|,]+.*$/u, "");
        return CAMPO_QUE_SO_LE.test(so) || METODO_QUE_SO_LE.test(so);
      }),
  );
};
