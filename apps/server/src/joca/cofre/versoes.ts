// Joca Studio — as versões antigas de uma entrada: quando mudou, o que mudou e repor. A lista nunca traz
// valores; ver um é pedido à parte, com a prova do dono. Puro.
import type {
  JocaVaultItemRevealed,
  JocaVaultVersionChange,
  JocaVaultVersionedEntry,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Equal from "effect/Equal";

import { conteudoDoItem, itemMudado, mostrarItem } from "./itens.ts";
import { loginMudado } from "./logins.ts";
import type {
  CofreGuardado,
  EntradaLogin,
  ItemGuardado,
  VersaoDoItem,
  VersaoDoLogin,
} from "./tipos.ts";

/**
 * Each version with its name. Older saves gave none: the moment names it, with its place among the
 * others of that same moment.
 */
const comNomes = <V extends { readonly vid?: string }>(
  anteriores: ReadonlyArray<V> | undefined,
  momento: (versao: V) => string,
) => {
  const vistas = new Map<string, number>();
  return (anteriores ?? []).map((versao) => {
    const quando = momento(versao);
    if (versao.vid !== undefined) return { nome: versao.vid, quando, versao };
    const antes = vistas.get(quando) ?? 0;
    vistas.set(quando, antes + 1);
    return { nome: antes === 0 ? quando : `${quando}~${antes}`, quando, versao };
  });
};

const doLoginComNomes = (login: EntradaLogin | undefined) =>
  comNomes(login?.anteriores, (versao: VersaoDoLogin) =>
    DateTime.formatIso(DateTime.makeUnsafe(versao.ate)),
  );
const doItemComNomes = (item: ItemGuardado | undefined) =>
  comNomes(item?.anteriores, (versao: VersaoDoItem) => versao.ate);

/** The item as that version had it. */
const itemDaVersao = (item: ItemGuardado, versao: VersaoDoItem): ItemGuardado =>
  ({
    ...item,
    label: versao.label,
    sites: versao.sites,
    ...(versao.totp === undefined ? {} : { totp: versao.totp }),
    ...(versao.dados === undefined ? {} : { dados: versao.dados }),
    ...(versao.valor === undefined ? {} : { valor: versao.valor }),
  }) as ItemGuardado;

export const versoesDe = (
  cofre: Pick<CofreGuardado, "logins" | "itens"> | null,
): ReadonlyArray<JocaVaultVersionedEntry> => {
  const logins = (cofre?.logins ?? []).flatMap((entrada) => {
    const anteriores = entrada.anteriores ?? [];
    if (anteriores.length === 0) return [];
    return [
      {
        id: entrada.id,
        kind: "login" as const,
        name: entrada.username,
        site: entrada.origin,
        versions: doLoginComNomes(entrada).map(({ nome, quando, versao }, i) => {
          const depois = anteriores[i - 1] ?? entrada;
          const changed: Array<JocaVaultVersionChange> = [];
          if (versao.password !== depois.password) changed.push("password");
          if (versao.username !== depois.username) changed.push("username");
          if ((versao.nota ?? "") !== (depois.nota ?? "")) changed.push("note");
          return { version: nome, at: quando, changed };
        }),
      },
    ];
  });
  const itens = (cofre?.itens ?? []).flatMap((item) => {
    const anteriores = item.anteriores ?? [];
    if (anteriores.length === 0) return [];
    return [
      {
        id: item.id,
        kind: item.kind,
        name: item.label,
        site: item.sites.join(", "),
        versions: doItemComNomes(item).map(({ nome, quando, versao }, i) => {
          const { ate: _, vid: __, label, sites, ...valor } = versao;
          const depois = anteriores[i - 1];
          const {
            label: labelDepois,
            sites: sitesDepois,
            ...valorDepois
          } = depois === undefined
            ? conteudoDoItem(item)
            : (({ ate: _, vid: __, ...resto }) => resto)(depois);
          const changed: Array<JocaVaultVersionChange> = [];
          if (label !== labelDepois) changed.push("name");
          if (!Equal.equals(sites, sitesDepois)) changed.push("sites");
          if (!Equal.equals(valor, valorDepois)) changed.push("value");
          return { version: nome, at: quando, changed };
        }),
      },
    ];
  });
  return [...logins, ...itens];
};

export const verVersao = (
  cofre: Pick<CofreGuardado, "logins" | "itens"> | null,
  id: string,
  versao: string,
  agoraMs: number,
): JocaVaultItemRevealed | null => {
  const login = cofre?.logins.find((entrada) => entrada.id === id);
  const doLogin = doLoginComNomes(login).find(({ nome }) => nome === versao)?.versao;
  if (doLogin !== undefined) {
    return {
      secret: doLogin.password,
      ...(doLogin.nota === undefined ? {} : { note: doLogin.nota }),
    };
  }
  const item = cofre?.itens?.find((candidato) => candidato.id === id);
  const doItem = doItemComNomes(item).find(({ nome }) => nome === versao)?.versao;
  return item === undefined || doItem === undefined
    ? null
    : mostrarItem(itemDaVersao(item, doItem), agoraMs);
};

/** The version becomes the current one, and the current one becomes a version. */
export const reporVersao = (
  cofre: CofreGuardado,
  id: string,
  versao: string,
  agora: number,
  agoraIso: string,
):
  | { readonly ok: true; readonly cofre: CofreGuardado; readonly nome: string }
  | { readonly ok: false; readonly motivo: "not-found" | "conflict" } => {
  const login = cofre.logins.find((entrada) => entrada.id === id);
  const doLogin = doLoginComNomes(login).find(({ nome }) => nome === versao)?.versao;
  if (login !== undefined && doLogin !== undefined) {
    const ocupado =
      doLogin.username !== login.username &&
      cofre.logins.some(
        (outra) =>
          outra !== login && outra.origin === login.origin && outra.username === doLogin.username,
      );
    if (ocupado) return { ok: false, motivo: "conflict" };
    const reposto = loginMudado(
      login,
      { username: doLogin.username, password: doLogin.password, nota: doLogin.nota ?? "" },
      agora,
    );
    return {
      ok: true,
      nome: login.origin,
      cofre: {
        ...cofre,
        logins: cofre.logins.map((entrada) => (entrada === login ? reposto : entrada)),
      },
    };
  }
  const item = cofre.itens?.find((candidato) => candidato.id === id);
  const doItem = doItemComNomes(item).find(({ nome }) => nome === versao)?.versao;
  if (item === undefined || doItem === undefined) return { ok: false, motivo: "not-found" };
  const reposto = itemMudado(
    item,
    { ...itemDaVersao(item, doItem), updatedAt: agoraIso },
    agoraIso,
  );
  return {
    ok: true,
    nome: reposto.label,
    cofre: {
      ...cofre,
      itens: cofre.itens!.map((outro) => (outro === item ? reposto : outro)),
    },
  };
};
