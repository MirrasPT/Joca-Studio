/**
 * The versions of one memory: its facts, each with its own count of changes, and what the memory
 * held before each change here. Joining two machines' facts is `@t3tools/shared/jocaMemoria`. Pure.
 */
import {
  IsoDateTime,
  JocaMemoryAside,
  type JocaMemoryChange,
  type JocaMemoryHistory,
  type JocaMemoryScope,
  JocaMemoryState,
} from "@t3tools/contracts";
import {
  destroyedTexts,
  destroyText,
  digest,
  dropLeftFact,
  EMPTY_MEMORY,
  forgetAside,
  forgetText,
  forgottenFigure,
  joinMemories,
  markPlain,
  plainTexts,
  setAside,
  viewMemory,
  writeMemory,
} from "@t3tools/shared/jocaMemoria";
import { temSegredo } from "@t3tools/shared/jocaSegredos";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import type { ENormal } from "./ameacas.ts";
import { lerEntradas } from "./ficheiros.ts";

const MAXIMO_DE_ANTERIORES = 20;

const Versao = Schema.Struct({
  id: Schema.String,
  updatedAt: IsoDateTime,
  entries: Schema.Array(Schema.String),
});
type Versao = typeof Versao.Type;

export const Registo = Schema.Struct({
  ...JocaMemoryState.fields,
  /** When what it holds now was written here. */
  desde: IsoDateTime,
  anteriores: Schema.Array(Versao),
  /**
   * Facts missing from the linked folder's file. Only this machine leaves them out: for the others
   * they are in the memory until the person deletes them for good.
   */
  foraDoFicheiro: Schema.optionalKey(Schema.Array(JocaMemoryAside)),
  /**
   * The memory's file as it was when this was written, just before writing it too. While the file
   * is still that one, the app stopped in between: it is what this record holds that counts.
   */
  porEscrever: Schema.optionalKey(
    Schema.Struct({
      texto: Schema.optionalKey(Schema.String),
      /** Instead of the text when it held a secret. */
      tamanho: Schema.optionalKey(Schema.Int),
      em: Schema.Number,
    }),
  ),
  /** The start of facts another machine sent that no memory can hold. */
  compridos: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type Registo = typeof Registo.Type;

type Edicoes = NonNullable<JocaMemoryChange["edited"]>;

export const mesmasEntradas = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean => {
  const deA = new Set(a);
  const deB = new Set(b);
  return deA.size === deB.size && a.every((entrada) => deB.has(entrada));
};

/** What the person said is no password: those exact texts, in this memory. */
export function normaisDe(estado: Pick<JocaMemoryState, "aside"> | null): ENormal {
  const normais = plainTexts(estado ?? EMPTY_MEMORY);
  return (texto) => normais.size > 0 && normais.has(digest(texto));
}

/** What looks like a password or a key, unless the person said that it is none. */
export function pareceSegredo(estado: Pick<JocaMemoryState, "aside"> | null) {
  const eNormal = normaisDe(estado);
  return (texto: string) => temSegredo(texto) && !eNormal(texto);
}

/** What says which file was there before a write, without the text of a secret. */
export const escritaPorFazer = ({
  texto,
  em,
}: {
  readonly texto: string;
  readonly em: number;
}): NonNullable<Registo["porEscrever"]> =>
  lerEntradas(texto).some(temSegredo) ? { tamanho: texto.length, em } : { texto, em };

const iguais = <A>(a: ReadonlyArray<A>, b: ReadonlyArray<A>) =>
  a.length === b.length && a.every((item, n) => item === b[n]);

const versoesSem = (anteriores: ReadonlyArray<Versao>, sai: (texto: string) => boolean) =>
  anteriores.flatMap((versao) => {
    const entries = versao.entries.filter((texto) => !sai(texto));
    if (entries.length === versao.entries.length) return [versao];
    return entries.length === 0 ? [] : [{ ...versao, entries }];
  });

const textosVivos = ({ facts }: JocaMemoryState) => new Set(facts.map(({ text }) => text));

/** What the person destroyed, here or on another machine, since `antes`. */
export function destruidosDesde(antes: Registo | null, agora: JocaMemoryState) {
  const jaSabidos = new Set((antes?.aside ?? []).map(({ id }) => id));
  return new Set(
    destroyedTexts({
      aside: agora.aside.filter(({ id, text }) => text === "" && !jaSabidos.has(id)),
    }).keys(),
  );
}

/**
 * The record with what looks like a password kept in one place only. Whatever left the memory waits
 * among the facts left out, once, for the person: the rules that find secrets make mistakes, so they
 * hide and never destroy. What the person destroyed leaves the versions too. The same record when
 * there was nothing to do.
 */
export function comPerguntas(registo: Registo, antes: Registo | null = registo): Registo {
  const parece = pareceSegredo(registo);
  const destruidos = destruidosDesde(antes, registo);
  const destruido = (texto: string) => destruidos.size > 0 && destruidos.has(digest(texto));
  const vivos = textosVivos(registo);
  // Oldest first: a text is as old as the first version that has it.
  const guardados = [
    ...(antes?.facts ?? []).map(({ text, at }) => ({ text, at })),
    ...registo.anteriores.flatMap(({ entries, updatedAt }) =>
      entries.map((text) => ({ text, at: updatedAt })),
    ),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  let estado: JocaMemoryState = registo;
  for (const { text, at } of guardados) {
    if (text === null || vivos.has(text) || !parece(text) || destruido(text)) continue;
    estado = setAside(estado, text, at);
  }
  const anteriores = versoesSem(
    registo.anteriores,
    (texto) => parece(texto) || (destruido(texto) && !vivos.has(texto)),
  );
  const compridos = (registo.compridos ?? []).map((inicio) => (temSegredo(inicio) ? "…" : inicio));
  const porEscrever =
    registo.porEscrever?.texto === undefined
      ? registo.porEscrever
      : escritaPorFazer({ texto: registo.porEscrever.texto, em: registo.porEscrever.em });
  if (
    estado === registo &&
    iguais(anteriores, registo.anteriores) &&
    iguais(compridos, registo.compridos ?? []) &&
    porEscrever?.texto === registo.porEscrever?.texto
  ) {
    return registo;
  }
  const { compridos: _, porEscrever: __, ...resto } = registo;
  return {
    ...resto,
    facts: estado.facts,
    aside: estado.aside,
    anteriores,
    ...(compridos.length === 0 ? {} : { compridos }),
    ...(porEscrever === undefined ? {} : { porEscrever }),
  };
}

/** A record nobody reads any more, or a copy of one, without those texts; the same one without any. */
export function semTextos(registo: Registo, sai: (texto: string) => boolean): Registo {
  const fora = registo.foraDoFicheiro ?? [];
  const escrito = registo.porEscrever?.texto;
  const comEles = ({ id, text }: JocaMemoryAside) =>
    sai(text) || (id.startsWith("figura:") && id.slice("figura:".length).split("→").some(sai));
  if (
    !registo.facts.some(({ text }) => text !== null && sai(text)) &&
    !registo.anteriores.some(({ entries }) => entries.some(sai)) &&
    ![...registo.aside, ...fora].some(comEles) &&
    !(registo.compridos ?? []).some(sai) &&
    (escrito === undefined || !lerEntradas(escrito).some(sai))
  ) {
    return registo;
  }
  const { foraDoFicheiro: _, compridos = [], porEscrever, ...resto } = registo;
  const ficam = fora.filter((posto) => !comEles(posto));
  return {
    ...resto,
    facts: registo.facts.filter(({ text }) => text === null || !sai(text)),
    aside: registo.aside.filter((posto) => !comEles(posto)),
    anteriores: versoesSem(registo.anteriores, sai),
    ...(ficam.length === 0 ? {} : { foraDoFicheiro: ficam }),
    ...(compridos.length === 0
      ? {}
      : { compridos: compridos.map((inicio) => (sai(inicio) ? "…" : inicio)) }),
    ...(porEscrever === undefined
      ? {}
      : {
          porEscrever:
            escrito === undefined || !lerEntradas(escrito).some(sai)
              ? porEscrever
              : { tamanho: escrito.length, em: porEscrever.em },
        }),
  };
}

const escondidos = (registo: Registo | null) =>
  new Set((registo?.foraDoFicheiro ?? []).map(({ text }) => text));

const vista = (registo: Registo, limite: number) =>
  viewMemory(registo, limite, escondidos(registo));

export const entradasDe = (registo: Registo | null, limite: number): ReadonlyArray<string> =>
  registo === null ? [] : vista(registo, limite).entries;

export const porJuntar = (registo: Registo | null, limite: number) =>
  registo === null ? [] : vista(registo, limite).left;

/** The record with other facts; what the memory held until now joins the earlier versions. */
function comFactos(
  registo: Registo | null,
  estado: JocaMemoryState,
  quando: number,
  limite: number,
  fora = registo?.foraDoFicheiro ?? [],
): Registo {
  const parece = pareceSegredo(estado);
  const semEles = (entradas: ReadonlyArray<string>) => entradas.filter((texto) => !parece(texto));
  const antes = semEles(entradasDe(registo, limite));
  const desde = DateTime.formatIso(DateTime.makeUnsafe(quando));
  // One deleted or changed on purpose meanwhile waits for nothing.
  const vivos = textosVivos(estado);
  const foraDoFicheiro = fora.filter(({ text }) => vivos.has(text));
  const { facts, aside } = estado;
  const { foraDoFicheiro: _, ...resto } = registo ?? { desde, anteriores: [], foraDoFicheiro: [] };
  const novo: Registo = {
    ...resto,
    facts,
    aside,
    ...(foraDoFicheiro.length === 0 ? {} : { foraDoFicheiro }),
  };
  if (registo === null || mesmasEntradas(antes, semEles(entradasDe(novo, limite)))) {
    return comPerguntas(novo, registo);
  }
  if (antes.length === 0) return comPerguntas({ ...novo, desde }, registo);
  const usados = new Set(registo.anteriores.map(({ id }) => id));
  let id = registo.desde;
  for (let n = 2; usados.has(id); n += 1) id = `${registo.desde}-${n}`;
  return comPerguntas(
    {
      ...novo,
      desde,
      anteriores: [
        { id, updatedAt: registo.desde, entries: [...antes] },
        ...registo.anteriores,
      ].slice(0, MAXIMO_DE_ANTERIORES),
    },
    registo,
  );
}

/** What the person said, while deleting it, of something marked as a password. */
export type RespostaDaPessoa = "apagar" | "guardar";

/** The record once the memory holds `entradas`; the same one when it already did. */
export function comEntradas(
  registo: Registo | null,
  entradas: ReadonlyArray<string>,
  opcoes: {
    readonly quando: number;
    readonly limite: number;
    readonly edicoes?: Edicoes | undefined;
    readonly segredos?: RespostaDaPessoa | undefined;
  },
): Registo | null {
  const { quando, limite, edicoes, segredos } = opcoes;
  const antes = registo ?? EMPTY_MEMORY;
  let estado = writeMemory(antes, entradas, {
    at: quando,
    limit: limite,
    edited: edicoes,
    hidden: escondidos(registo),
  });
  if (segredos !== undefined) {
    const responder = segredos === "apagar" ? destroyText : markPlain;
    const saiu = entradasDe(registo, limite).filter((texto) => !entradas.includes(texto));
    for (const texto of saiu.filter(pareceSegredo(antes))) {
      estado = responder(estado, texto, quando);
    }
  }
  const fora = registo?.foraDoFicheiro ?? [];
  const aindaFora = fora.filter(({ text }) => !entradas.includes(text));
  return estado === antes && aindaFora.length === fora.length
    ? registo
    : comFactos(registo, estado, quando, limite, aindaFora);
}

/** Words, figures and signs. Spaces and the punctuation of a sentence say nothing of the fact. */
const PEDACOS = /\d+(?:[.,:/h]\d+)*|\p{L}[\p{L}\p{M}]*|[^\s\p{L}\p{M}\d.,;:!?…]/gu;

const semAcentos = (palavra: string) =>
  palavra.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The same word mistyped: accents or capitals, two letters swapped, or one wrong inside it. */
function gralha(de: string, para: string): boolean {
  const a = semAcentos(de);
  const b = semAcentos(para);
  if (a === b) return true;
  const [curta, longa] = a.length <= b.length ? [a, b] : [b, a];
  if (curta.length < 4 || longa.length - curta.length > 1 || curta[0] !== longa[0]) return false;
  let n = 0;
  while (curta[n] === longa[n]) n += 1;
  const iguais = curta.length === longa.length;
  if (iguais && curta[n] === longa[n + 1] && curta[n + 1] === longa[n]) {
    return curta.slice(n + 2) === longa.slice(n + 2);
  }
  // A letter wrong, missing or extra: the ending stays (filho and filha are two), and with a
  // capital it may be a name, one letter from another (Maria and Marta are two).
  if (curta.at(-1) !== longa.at(-1) || /^\p{Lu}/u.test(de) || /^\p{Lu}/u.test(para)) return false;
  return curta.slice(iguais ? n + 1 : n) === longa.slice(n + 1);
}

/** The same sentence with figures changed or a word mistyped; anything else is another fact. */
function corrigido(de: string, para: string): boolean {
  const antes: ReadonlyArray<string> = de.match(PEDACOS) ?? [];
  const depois: ReadonlyArray<string> = para.match(PEDACOS) ?? [];
  return (
    antes.length === depois.length &&
    antes.every((um, n) => {
      const outro = depois[n]!;
      if (um === outro) return true;
      if (/^\d/u.test(um)) return /^\d/u.test(outro);
      return /^\p{L}/u.test(um) && /^\p{L}/u.test(outro) && gralha(um, outro);
    })
  );
}

/** Another figure may be another fact, an invoice for one, so the person gets to see the old one. */
export const mudouNumero = ({ from, to }: { readonly from: string; readonly to: string }) => {
  const numeros = (texto: string) =>
    (texto.match(PEDACOS) ?? []).filter((pedaco) => /^\d/u.test(pedaco)).join(" ");
  return numeros(from) !== numeros(to);
};

/** The old words among the facts left out, on every machine; the same change is there once. */
export function comAntigos(
  registo: Registo,
  edicoes: ReadonlyArray<{ readonly from: string; readonly to: string }>,
  quando: number,
): Registo {
  const semElas = edicoes.filter(({ from, to }) => !temSegredo(from) && !temSegredo(to));
  if (semElas.length === 0) return registo;
  const at = DateTime.formatIso(DateTime.makeUnsafe(quando));
  const novos = semElas
    .map(({ from, to }) => ({ id: `figura:${from}→${to}`, at, text: from }))
    .filter(
      ({ id }) =>
        !registo.aside.some((posto) => posto.id === id || posto.id === forgottenFigure(id)),
    );
  return { ...registo, aside: [...novos, ...registo.aside] };
}

/**
 * Which of the facts that left the linked folder's file are now which of the ones that came in it.
 * Only a correction with no other it could be, to a text the memory never held: one it did hold
 * is an old file saved over this one, and a wrong pair would change one fact into another.
 */
export function mudadosNoFicheiro(
  registo: Registo,
  sairam: ReadonlyArray<string>,
  entraram: ReadonlyArray<string>,
): Edicoes {
  const jaFoi = new Set([
    ...registo.facts.map(({ text }) => text),
    ...registo.anteriores.flatMap(({ entries }) => entries),
    ...registo.aside.map(({ text }) => text),
  ]);
  const pares = sairam.flatMap((from) =>
    entraram.filter((to) => corrigido(from, to)).map((to) => ({ from, to })),
  );
  return pares.filter(
    ({ from, to }) =>
      !jaFoi.has(to) &&
      pares.filter((par) => par.from === from).length === 1 &&
      pares.filter((par) => par.to === to).length === 1,
  );
}

/** The record without the facts the linked folder's file no longer has; they wait for the person. */
export function semOsDoFicheiro(
  registo: Registo,
  textos: ReadonlyArray<string>,
  quando: number,
  limite: number,
): Registo {
  const at = DateTime.formatIso(DateTime.makeUnsafe(quando));
  return comFactos(registo, registo, quando, limite, [
    ...textos.map((text, n) => ({ id: `ficheiro:${at}:${n}`, at, text })),
    ...(registo.foraDoFicheiro ?? []),
  ]);
}

export const comCopia = (
  registo: Registo | null,
  copia: JocaMemoryState,
  quando: number,
  limite: number,
): Registo => comFactos(registo, joinMemories(registo ?? EMPTY_MEMORY, copia), quando, limite);

export const semPorJuntar = (
  registo: Registo,
  id: string,
  quando: number,
  limite: number,
): Registo => comFactos(registo, dropLeftFact(registo, id, quando), quando, limite);

const postoDeFora = (registo: Registo | null, id: string) =>
  [...(registo?.foraDoFicheiro ?? []), ...(registo?.aside ?? [])].find(
    (posto) => posto.id === id && posto.text !== "",
  );

/** One of the facts left out, deleted for good on every machine; undefined when it is not one. */
export function esquecer(
  registo: Registo | null,
  id: string,
  quando: number,
  limite: number,
): Registo | undefined {
  const posto = postoDeFora(registo, id);
  if (registo === null || posto === undefined) return undefined;
  const { text } = posto;
  if (temSegredo(text) && !entradasDe(registo, limite).includes(text)) {
    return comFactos(registo, destroyText(registo, text, quando), quando, limite);
  }
  if (registo.foraDoFicheiro?.includes(posto)) {
    return comFactos(registo, forgetText(registo, text, quando), quando, limite);
  }
  return { ...registo, ...forgetAside(registo, id) };
}

/** The person said that one of the facts left out is no password; undefined when it is not there. */
export function naoESegredo(
  registo: Registo | null,
  id: string,
  quando: number,
): Registo | undefined {
  const posto = postoDeFora(registo, id);
  return registo === null || posto === undefined
    ? undefined
    : { ...registo, ...markPlain(registo, posto.text, quando) };
}

/** The record with those texts waiting for the person, but for the ones it knows about. */
export function comEstesPorPerguntar(
  registo: Registo | null,
  textos: ReadonlyArray<string>,
  quando: number,
): Registo {
  const at = DateTime.formatIso(DateTime.makeUnsafe(quando));
  const antes = registo ?? { ...EMPTY_MEMORY, desde: at, anteriores: [] };
  const vivos = textosVivos(antes);
  const destruidos = destroyedTexts(antes);
  const estado = textos
    .filter((texto) => !vivos.has(texto) && !destruidos.has(digest(texto)))
    .filter(pareceSegredo(antes))
    .reduce((ate: JocaMemoryState, texto) => setAside(ate, texto, at), antes);
  return estado === antes ? antes : { ...antes, ...estado };
}

/** The record without that earlier version, or that fact left out deleted for good. */
export function semVersao(
  registo: Registo | null,
  id: string,
  quando: number,
  limite: number,
): Registo | undefined {
  if (registo === null) return undefined;
  const anteriores = registo.anteriores.filter((versao) => versao.id !== id);
  return anteriores.length === registo.anteriores.length
    ? esquecer(registo, id, quando, limite)
    : { ...registo, anteriores };
}

/** The facts left out, each text that looks like a password once and only while it is out. */
function deFora(registo: Registo | null, limite: number) {
  if (registo === null) return [];
  const parece = pareceSegredo(registo);
  const vistos = new Set(entradasDe(registo, limite));
  return [
    ...(registo.foraDoFicheiro ?? []).map((posto) => ({
      ...posto,
      reason: "gone-from-file" as const,
    })),
    ...registo.aside,
  ].flatMap((posto) => {
    if (posto.text === "") return [];
    if (!temSegredo(posto.text)) return [posto];
    if (vistos.has(posto.text)) return [];
    vistos.add(posto.text);
    return [parece(posto.text) ? { ...posto, secret: true } : posto];
  });
}

export const historicoDe = (registo: Registo | null, limite: number): JocaMemoryHistory => ({
  previous: registo?.anteriores ?? [],
  replaced: deFora(registo, limite).map(({ at, text, ...posto }) => ({
    ...posto,
    updatedAt: at,
    entries: [text],
  })),
});

/** How many of the facts left out look like a password and wait for the person to say. */
export const porResponder = (registo: Registo | null, limite: number): number =>
  deFora(registo, limite).filter((posto) => "secret" in posto).length;

/** What the memory holds after going back: a whole version, or one more fact that lost its place. */
export function entradasAoRepor(
  registo: Registo | null,
  id: string,
  agora: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  const versao = registo?.anteriores.find((anterior) => anterior.id === id);
  // Versions never hold a secret, so going back to one does not take away one the memory has.
  if (versao !== undefined) {
    return [...new Set([...versao.entries, ...agora.filter(pareceSegredo(registo))])];
  }
  const texto = postoDeFora(registo, id)?.text;
  return texto === undefined ? undefined : [...new Set([...agora, texto])];
}

/** What one action did: new facts, deleted ones, and the ones it only put in other words. */
export function diferenca(
  scope: JocaMemoryScope,
  antes: ReadonlyArray<string>,
  depois: ReadonlyArray<string>,
  edicoes: Edicoes = [],
): JocaMemoryChange {
  const edited = edicoes.filter(
    ({ from, to }) =>
      antes.includes(from) && !depois.includes(from) && !antes.includes(to) && depois.includes(to),
  );
  return {
    scope,
    added: depois.filter(
      (entrada) => !antes.includes(entrada) && !edited.some(({ to }) => to === entrada),
    ),
    removed: antes.filter(
      (entrada) => !depois.includes(entrada) && !edited.some(({ from }) => from === entrada),
    ),
    ...(edited.length === 0 ? {} : { edited }),
  };
}

const semSegredo = (entradas: ReadonlyArray<string>) =>
  entradas.filter((entrada) => !temSegredo(entrada));

/** What a chat keeps of a change: never a secret, which undoing must not bring back. */
export function mudancaSemSegredos(mudanca: JocaMemoryChange): JocaMemoryChange {
  const edited = mudanca.edited?.filter(({ from, to }) => !temSegredo(from) && !temSegredo(to));
  const { edited: _, ...resto } = mudanca;
  return {
    ...resto,
    added: semSegredo(mudanca.added),
    removed: semSegredo(mudanca.removed),
    ...(edited === undefined || edited.length === 0 ? {} : { edited }),
  };
}

/**
 * The memory without that change, as far as it still goes: what was changed since stays as it is
 * now, and `falta` has what could not come back.
 */
export function desfazer(
  entradas: ReadonlyArray<string>,
  mudanca: JocaMemoryChange,
  cabe: (entradas: ReadonlyArray<string>) => boolean,
): {
  readonly entradas: ReadonlyArray<string>;
  readonly edicoes: Edicoes;
  readonly falta: ReadonlyArray<string>;
} {
  let novas = entradas.filter((entrada) => !mudanca.added.includes(entrada));
  const edicoes: Array<{ from: string; to: string }> = [];
  const falta: Array<string> = [];
  for (const { from, to } of mudanca.edited ?? []) {
    if (novas.includes(from)) {
      novas = novas.filter((entrada) => entrada !== to);
      continue;
    }
    // Edited again or deleted since: the old text next to the new one would repeat the fact.
    const trocadas = novas.map((entrada) => (entrada === to ? from : entrada));
    if (!novas.includes(to) || !cabe(trocadas)) {
      falta.push(from);
      continue;
    }
    novas = trocadas;
    edicoes.push({ from: to, to: from });
  }
  for (const entrada of mudanca.removed) {
    if (novas.includes(entrada)) continue;
    if (cabe([...novas, entrada])) novas = [...novas, entrada];
    else falta.push(entrada);
  }
  return { entradas: novas, edicoes, falta };
}
