// Joca Studio — o que entra no cofre de uma vez (um ficheiro ou uma cópia posta de lado). A mesma função
// diz o que vai acontecer e faz: a pré-visualização é este resultado, deitado fora. Puro.
import type {
  JocaCofreEntradaImportada,
  JocaVaultImportChoice,
  JocaVaultImportComparison,
  JocaVaultImportCounts,
  JocaVaultImportResult,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";

import { MAX_CARTOES, resumoDoCartao } from "../cartoes.ts";
import { conteudoDoItem, itemMudado, MAX_ITENS } from "../itens.ts";
import { loginMudado, loginPrincipal, MAX_VERSOES } from "../logins.ts";
import type { CartaoGuardado, CofreGuardado, EntradaLogin, ItemGuardado } from "../tipos.ts";

type Login = Extract<JocaCofreEntradaImportada, { readonly tipo: "login" }>;
type Item = Extract<JocaCofreEntradaImportada, { readonly tipo: "item" }>;
type Cartao = Extract<JocaCofreEntradaImportada, { readonly tipo: "cartao" }>;

/** Everything a vault kept aside holds, as an import: what is missing comes back. */
export const entradasDoCofre = (cofre: CofreGuardado): ReadonlyArray<JocaCofreEntradaImportada> => [
  ...cofre.logins.map(({ anteriores, id, nota, origin, password, reserva, username }) => ({
    tipo: "login" as const,
    key: id,
    origin,
    username,
    password,
    ...(nota === undefined ? {} : { nota }),
    ...(reserva === undefined ? {} : { reserva }),
    ...(anteriores === undefined ? {} : { anteriores }),
  })),
  ...(cofre.itens ?? []).map((item) => {
    const { label, sites, ...valor } = conteudoDoItem(item);
    return {
      tipo: "item" as const,
      key: item.id,
      kind: item.kind,
      label,
      sites,
      ...valor,
      ...(item.anteriores === undefined ? {} : { anteriores: item.anteriores }),
    };
  }),
  ...cofre.cartoes.map(({ brand, cvc, expMonth, expYear, holder, id, label, last4, number }) => ({
    tipo: "cartao" as const,
    key: id,
    label,
    brand,
    last4,
    expMonth,
    expYear,
    holder,
    number,
    cvc,
  })),
];

export type Juncao =
  | {
      readonly ok: true;
      readonly cofre: CofreGuardado;
      /** Anything at all to write down. */
      readonly mudou: boolean;
      readonly comparacao: JocaVaultImportComparison;
      readonly resultado: JocaVaultImportResult;
    }
  | { readonly ok: false; readonly detalhe: string };

/** Positions of a list by key: a file may hold tens of thousands of entries. */
const indice = <E>(lista: ReadonlyArray<E>, chaveDe: (elemento: E) => string) => {
  const posicoes = new Map<string, Array<number>>();
  const anotar = (i: number) => {
    const chave = chaveDe(lista[i]!);
    const la = posicoes.get(chave);
    if (la === undefined) posicoes.set(chave, [i]);
    else if (!la.includes(i)) la.push(i);
  };
  lista.forEach((_, i) => anotar(i));
  return { anotar, de: (chave: string): ReadonlyArray<number> => posicoes.get(chave) ?? [] };
};

const conta = (login: { readonly origin: string; readonly username: string }) =>
  `${login.origin}\u0000${login.username}`;
const nomeDoItem = (kind: string, label: string) => `${kind}\u0000${label.toLowerCase()}`;
/** Equal values give equal text, whatever the order of their fields. */
const estavel = (valor: unknown): string =>
  typeof valor === "object" && valor !== null
    ? JSON.stringify(
        Object.entries(valor)
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .map(([nome, dentro]) => [nome, estavel(dentro)]),
      )
    : String(valor);
const valorDoItem = (item: ItemGuardado) => {
  const { label: _, sites: __, ...valor } = conteudoDoItem(item);
  return `${item.kind}\u0000${estavel(valor)}`;
};

type Versao = { readonly vid?: string; readonly ate: number | string };
const semNome = ({ vid: _, ...versao }: Versao) => versao;
const recentesPrimeiro = (a: Versao, b: Versao) => (a.ate < b.ate ? 1 : a.ate > b.ate ? -1 : 0);

export const juntarEntradas = (
  original: CofreGuardado,
  entradas: ReadonlyArray<JocaCofreEntradaImportada>,
  escolhas: ReadonlyMap<string, JocaVaultImportChoice>,
  agora: number,
  agoraIso: string,
  novoId: () => string,
): Juncao => {
  const logins = [...original.logins];
  const itens = [...(original.itens ?? [])];
  const cartoes = [...original.cartoes];
  const porConta = indice(logins, conta);
  const porNome = indice(itens, (item) => nomeDoItem(item.kind, item.label));
  const porValor = indice(itens, valorDoItem);
  const porNumero = indice(cartoes, (cartao) => cartao.number);
  const added: { -readonly [K in keyof JocaVaultImportCounts]: number } = {
    logins: 0,
    codes: 0,
    others: 0,
    cards: 0,
  };
  const conflicts: Array<JocaVaultImportComparison["conflicts"][number]> = [];
  let equal = 0;
  let replaced = 0;
  let kept = 0;
  let both = 0;
  let notas = 0;
  let versoes = 0;
  let deFora = 0;
  // Entries whose state from before this import is already kept, or that did not exist before it.
  const guardadas = new Set<string>();

  /** One old version per entry and per import: the one from before it started. */
  const umaVersao = <
    E extends { readonly id: string; readonly anteriores?: ReadonlyArray<Versao> },
  >(
    antes: E,
    depois: E,
  ): E => {
    if (depois.anteriores === antes.anteriores) return depois;
    if (!guardadas.has(antes.id)) {
      guardadas.add(antes.id);
      return depois;
    }
    const { anteriores: _, ...resto } = depois;
    return (
      antes.anteriores === undefined ? resto : { ...resto, anteriores: antes.anteriores }
    ) as E;
  };

  /** The old versions a copy brings join the ones here; the ones here never leave for them. */
  const comAsDaCopia = <E extends { readonly anteriores?: ReadonlyArray<V> }, V extends Versao>(
    lista: Array<E>,
    i: number,
    daCopia: ReadonlyArray<V> | undefined,
  ) => {
    const atuais = lista[i]!.anteriores ?? [];
    const faltam = (daCopia ?? []).filter(
      (versao) => !atuais.some((outra) => Equal.equals(semNome(outra), semNome(versao))),
    );
    const cabem = faltam
      .toSorted(recentesPrimeiro)
      .slice(0, Math.max(0, MAX_VERSOES - atuais.length));
    deFora += faltam.length - cabem.length;
    versoes += cabem.length;
    if (cabem.length > 0) {
      lista[i] = { ...lista[i]!, anteriores: [...atuais, ...cabem].sort(recentesPrimeiro) };
    }
  };

  const juntarLogin = (entrada: Login, reserva: boolean) => {
    const id = novoId();
    guardadas.add(id);
    logins.push({
      id,
      origin: entrada.origin,
      username: entrada.username,
      password: entrada.password,
      createdAt: agora,
      updatedAt: agora,
      ...(entrada.nota === undefined ? {} : { nota: entrada.nota }),
      ...(reserva ? { reserva: true } : {}),
      ...(entrada.anteriores === undefined
        ? {}
        : { anteriores: entrada.anteriores.slice(0, MAX_VERSOES) }),
    });
    porConta.anotar(logins.length - 1);
  };

  const login = (entrada: Login) => {
    const daConta = porConta.de(conta(entrada)).map((i) => logins[i]!);
    const principal = loginPrincipal({ logins: daConta, nunca: [] }, entrada);
    if (principal === undefined) {
      juntarLogin(entrada, false);
      added.logins++;
      return;
    }
    const posicao = (login: EntradaLogin) =>
      porConta.de(conta(entrada)).find((i) => logins[i] === login)!;
    const mesmaPassword = daConta.filter((outra) => outra.password === entrada.password);
    const igual =
      mesmaPassword.find((outra) => entrada.nota === undefined || outra.nota === entrada.nota) ??
      // Uma nota que o cofre não tinha junta-se, sem perguntar.
      mesmaPassword.find((outra) => outra.nota === undefined);
    if (igual !== undefined) {
      equal++;
      const i = posicao(igual);
      if (entrada.nota !== undefined && igual.nota === undefined) {
        logins[i] = umaVersao(igual, loginMudado(igual, { nota: entrada.nota }, agora));
        notas++;
      }
      comAsDaCopia(logins, i, entrada.anteriores);
      return;
    }
    // A cópia de reserva de uma cópia posta de lado volta como reserva, sem perguntar.
    if (entrada.reserva === true) {
      juntarLogin(entrada, true);
      added.logins++;
      return;
    }
    conflicts.push({
      key: entrada.key,
      kind: "login",
      name: entrada.username,
      site: entrada.origin,
    });
    switch (escolhas.get(entrada.key) ?? "keep") {
      case "keep":
        kept++;
        return;
      case "replace": {
        const i = posicao(principal);
        logins[i] = umaVersao(
          principal,
          loginMudado(principal, { password: entrada.password, nota: entrada.nota }, agora),
        );
        comAsDaCopia(logins, i, entrada.anteriores);
        replaced++;
        return;
      }
      case "both":
        juntarLogin(entrada, true);
        both++;
    }
  };

  const construir = (entrada: Item, label: string): ItemGuardado | null => {
    const comum = {
      id: novoId(),
      label,
      sites: entrada.sites,
      createdAt: agoraIso,
      updatedAt: agoraIso,
    };
    switch (entrada.kind) {
      case "totp":
        return entrada.totp === undefined ? null : { ...comum, kind: "totp", totp: entrada.totp };
      case "personal":
        return entrada.dados === undefined
          ? null
          : { ...comum, kind: "personal", dados: entrada.dados };
      default:
        return entrada.valor === undefined
          ? null
          : { ...comum, kind: entrada.kind, valor: entrada.valor };
    }
  };

  const proximo = new Map<string, number>();
  const juntarItem = (item: ItemGuardado, anteriores: Item["anteriores"]) => {
    guardadas.add(item.id);
    itens.push(
      anteriores === undefined ? item : { ...item, anteriores: anteriores.slice(0, MAX_VERSOES) },
    );
    porNome.anotar(itens.length - 1);
    porValor.anotar(itens.length - 1);
  };

  const item = (entrada: Item) => {
    const novo = construir(entrada, entrada.label);
    if (novo === null) return;
    const valor = valorDoItem(novo);
    // O mesmo valor no mesmo site, com outro nome, também é igual: dois deixavam o assistente sem saber qual.
    const repetido = porValor.de(valor).find((i) => {
      const outro = itens[i]!;
      return (
        valorDoItem(outro) === valor &&
        (outro.sites.some((site) => novo.sites.includes(site)) ||
          outro.label.toLowerCase() === novo.label.toLowerCase())
      );
    });
    if (repetido !== undefined) {
      equal++;
      comAsDaCopia(itens, repetido, entrada.anteriores);
      return;
    }
    const nome = nomeDoItem(novo.kind, novo.label);
    const sitios = estavel([...novo.sites].sort());
    const homonimo = porNome
      .de(nome)
      .find((i) => novo.kind === "personal" || estavel([...itens[i]!.sites].sort()) === sitios);
    const contar = () => {
      if (novo.kind === "totp") added.codes++;
      else added.others++;
    };
    if (homonimo === undefined) {
      juntarItem(novo, entrada.anteriores);
      contar();
      return;
    }
    conflicts.push({
      key: entrada.key,
      kind: novo.kind,
      name: novo.label,
      site: novo.sites[0] ?? "",
    });
    switch (escolhas.get(entrada.key) ?? "keep") {
      case "keep":
        kept++;
        return;
      case "replace": {
        const outro = itens[homonimo]!;
        itens[homonimo] = umaVersao(
          outro,
          itemMudado(
            outro,
            {
              ...novo,
              id: outro.id,
              label: outro.label,
              createdAt: outro.createdAt,
              ...(outro.anteriores === undefined ? {} : { anteriores: outro.anteriores }),
            },
            agoraIso,
          ),
        );
        porValor.anotar(homonimo);
        comAsDaCopia(itens, homonimo, entrada.anteriores);
        replaced++;
        return;
      }
      case "both": {
        let n = proximo.get(nome) ?? 2;
        const com = () => `${entrada.label.slice(0, 74)} (${n})`;
        while (porNome.de(nomeDoItem(novo.kind, com())).length > 0) n++;
        proximo.set(nome, n + 1);
        juntarItem({ ...novo, label: com() }, entrada.anteriores);
        both++;
      }
    }
  };

  const cartao = (entrada: Cartao) => {
    const { tipo: _, key, ...dados } = entrada;
    const posicoes = porNumero.de(dados.number);
    const doNumero = posicoes.map((i) => cartoes[i]!);
    const validade = (c: Pick<CartaoGuardado, "expMonth" | "expYear">) =>
      `${c.expMonth}/${c.expYear}`;
    if (doNumero.some((outro) => validade(outro) === validade(dados))) {
      equal++;
      return;
    }
    const novo = { ...dados, id: novoId(), rev: 1, createdAt: agoraIso, updatedAt: agoraIso };
    const atual = doNumero[0];
    const juntarCartao = () => {
      cartoes.push(novo);
      porNumero.anotar(cartoes.length - 1);
    };
    if (atual === undefined) {
      juntarCartao();
      added.cards++;
      return;
    }
    conflicts.push({ key, kind: "card", name: resumoDoCartao(novo), site: "" });
    switch (escolhas.get(key) ?? "keep") {
      case "keep":
        kept++;
        return;
      case "replace":
        cartoes[posicoes[0]!] = {
          ...novo,
          id: atual.id,
          createdAt: atual.createdAt,
          rev: atual.rev + 1,
        };
        replaced++;
        return;
      case "both":
        juntarCartao();
        both++;
    }
  };

  for (const entrada of entradas) {
    if (entrada.tipo === "login") login(entrada);
    else if (entrada.tipo === "item") item(entrada);
    else cartao(entrada);
  }
  if (itens.length > Math.max(MAX_ITENS, original.itens?.length ?? 0)) {
    return { ok: false, detalhe: "Too many saved items." };
  }
  if (cartoes.length > Math.max(MAX_CARTOES, original.cartoes.length)) {
    return { ok: false, detalhe: "Too many saved cards." };
  }
  const somados = added.logins + added.codes + added.others + added.cards;
  return {
    ok: true,
    cofre: { ...original, logins, itens, cartoes },
    mudou: somados + both + replaced + notas + versoes > 0,
    comparacao: { added, equal, conflicts, ...(versoes > 0 ? { versions: versoes } : {}) },
    resultado: {
      added: somados,
      replaced,
      kept,
      both,
      equal,
      ...(deFora > 0 ? { leftOutVersions: deFora } : {}),
    },
  };
};
