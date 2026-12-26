// JOCA: COFRE-SRV — regras puras das palavras-passe no cofre do servidor. Cópia adaptada de
// apps/desktop/src/joca/cofre/regras.ts (U3), com `logins` em vez de `entradas`: uma entrada só se
// preenche numa origem exatamente igual à dela (esquema + anfitrião + porta).
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A name made on the spot, in a pure module.
import * as NodeCrypto from "node:crypto";

import type { EntradaLogin } from "./tipos.ts";

export const MAX_VERSOES = 20;

/** Newest first; the oldest ones leave. Each gets a name no other version ever has. */
export const comVersao = <V extends { readonly vid?: string }>(
  anteriores: ReadonlyArray<V> | undefined,
  versao: V,
): ReadonlyArray<V> =>
  [{ ...versao, vid: NodeCrypto.randomUUID() }, ...(anteriores ?? [])].slice(0, MAX_VERSOES);

export interface Logins {
  readonly logins: ReadonlyArray<EntradaLogin>;
  readonly nunca: ReadonlyArray<string>;
}

/** What the app may see of an entry: nothing secret. */
export type EntradaVisivel = Omit<EntradaLogin, "password" | "nota" | "anteriores">;

export interface Credencial {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

export const semPassword = ({
  password: _password,
  nota: _nota,
  anteriores: _anteriores,
  ...rest
}: EntradaLogin): EntradaVisivel => rest;

/** Only serialized http(s) origins ("https://a.test", "http://localhost:5173"); never "null". */
export const origemPreenchivel = (origin: string): boolean => {
  if (!/^https?:\/\/[^/?#]+$/.test(origin)) return false;
  try {
    return new URL(origin).origin === origin;
  } catch {
    return false;
  }
};

/**
 * The origin of a site as the owner or a password file writes it ("github.com", "https://loja.pt/conta",
 * "localhost:5173"); null when it is not a website. It decides where a secret is filled in: it may only
 * ever refuse more than the URL parser does, never accept an origin the parser would not give.
 */
export const origemDeSite = (texto: string): string | null => {
  const escrito = texto.trim();
  // The parser drops these, so what it reads would be another address than the one written.
  if (/[\p{Cc}\p{Cf}]/u.test(escrito)) return null;
  const comEsquema = /^[a-z][a-z0-9+.-]*:\/\//i.test(escrito);
  if (escrito === "" || (comEsquema && !/^https?:\/\//i.test(escrito))) return null;
  let url: URL;
  try {
    url = new URL(comEsquema ? escrito : `https://${escrito}`);
  } catch {
    return null;
  }
  // An email address would read as the site after its "@".
  if (!comEsquema && (url.username !== "" || url.password !== "")) return null;
  const anfitriao = url.hostname;
  // The parser also reads "1234" or "24.12" as an IP address: only one written in full counts.
  if (/^\d+\.\d+\.\d+\.\d+$/.test(anfitriao)) {
    if (!escrito.includes(anfitriao)) return null;
  } else if (!anfitriao.startsWith("[")) {
    const nomes = anfitriao.replace(/\.$/, "").split(".");
    if (!nomes.every((nome) => /^[a-z0-9_-]+$/.test(nome))) return null;
    // A lone word is a machine of the local network only when written as an address.
    const comoEndereco = comEsquema || /^[^/?#\\]*:\d+([/?#\\]|$)/.test(escrito);
    if (nomes.length === 1 && nomes[0] !== "localhost" && !comoEndereco) return null;
  }
  return origemPreenchivel(url.origin) ? url.origin : null;
};

const mesma = (entrada: EntradaLogin, credencial: Pick<Credencial, "origin" | "username">) =>
  entrada.origin === credencial.origin && entrada.username === credencial.username;

/** The one that fills; a reserve copy only when it is alone. */
export const loginPrincipal = (
  cofre: Logins,
  credencial: Pick<Credencial, "origin" | "username">,
): EntradaLogin | undefined => {
  const iguais = cofre.logins.filter((entrada) => mesma(entrada, credencial));
  return iguais.find((entrada) => entrada.reserva !== true) ?? iguais[0];
};

/** The entry with what it was before kept, when anything that matters changed. */
export const loginMudado = (
  entrada: EntradaLogin,
  mudanca: {
    readonly username?: string | undefined;
    readonly password?: string | undefined;
    readonly nota?: string | undefined;
  },
  agora: number,
): EntradaLogin => {
  const { nota: notaAntes, ...semNota } = entrada;
  const username = mudanca.username ?? entrada.username;
  const password = mudanca.password ?? entrada.password;
  const nota = mudanca.nota ?? notaAntes ?? "";
  const mudou =
    username !== entrada.username || password !== entrada.password || nota !== (notaAntes ?? "");
  return {
    ...semNota,
    username,
    password,
    ...(nota === "" ? {} : { nota }),
    updatedAt: agora,
    ...(mudou
      ? {
          anteriores: comVersao(entrada.anteriores, {
            ate: agora,
            username: entrada.username,
            password: entrada.password,
            ...(notaAntes === undefined ? {} : { nota: notaAntes }),
          }),
        }
      : {}),
  };
};

/** "nova", "atualizar", or nothing to offer (site in "Never" or the same credential). */
export const ofertaPara = (
  cofre: Logins,
  credencial: Credencial,
): "nova" | "atualizar" | undefined => {
  if (cofre.nunca.includes(credencial.origin)) return undefined;
  const existente = loginPrincipal(cofre, credencial);
  if (!existente) return "nova";
  return existente.password === credencial.password ? undefined : "atualizar";
};

export const guardarCredencial = <C extends Logins>(
  cofre: C,
  credencial: Credencial,
  agora: number,
  novoId: () => string,
): C => {
  const existente = loginPrincipal(cofre, credencial);
  if (existente) {
    return {
      ...cofre,
      logins: cofre.logins.map((entrada) =>
        entrada === existente
          ? loginMudado(entrada, { password: credencial.password }, agora)
          : entrada,
      ),
    };
  }
  return {
    ...cofre,
    logins: [
      ...cofre.logins,
      {
        id: novoId(),
        origin: credencial.origin,
        username: credencial.username,
        password: credencial.password,
        createdAt: agora,
        updatedAt: agora,
      },
    ],
  };
};

export interface CredencialImportada extends Credencial {
  /** When the password last changed where it came from. */
  readonly alteradaEm: number;
}

/**
 * Same origin + user never duplicates. The imported one replaces the vault's only when it changed
 * there after the vault's last change (and differs); importing twice changes nothing.
 */
export const juntarImportadas = <C extends Logins>(
  cofre: C,
  credenciais: ReadonlyArray<CredencialImportada>,
  agora: number,
  novoId: () => string,
): {
  readonly cofre: C;
  readonly contagem: { readonly imported: number; readonly updated: number; readonly kept: number };
} => {
  let atual = cofre;
  let imported = 0;
  let updated = 0;
  let kept = 0;
  for (const credencial of credenciais) {
    const existente = loginPrincipal(atual, credencial);
    if (
      existente &&
      (existente.password === credencial.password || credencial.alteradaEm <= existente.updatedAt)
    ) {
      kept += 1;
      continue;
    }
    if (existente) updated += 1;
    else imported += 1;
    atual = guardarCredencial(atual, credencial, agora, novoId);
  }
  return { cofre: atual, contagem: { imported, updated, kept } };
};

export type Escolha = { readonly id: string } | { readonly username?: string | undefined };

export type Escolhida =
  | { readonly ok: true; readonly entrada: EntradaLogin }
  | {
      readonly ok: false;
      readonly reason: "noLogin" | "ambiguous";
      readonly usernames?: ReadonlyArray<string>;
    };

/** The entry to fill in a frame of `origemFrame`; never one of another origin. */
export const escolherParaPreencher = (
  cofre: Logins,
  origemFrame: string,
  escolha: Escolha,
): Escolhida => {
  const daOrigem = cofre.logins.filter((entrada) => entrada.origin === origemFrame);
  if ("id" in escolha) {
    const entrada = daOrigem.find((candidata) => candidata.id === escolha.id);
    return entrada ? { ok: true, entrada } : { ok: false, reason: "noLogin" };
  }
  const doUtilizador =
    escolha.username === undefined
      ? daOrigem
      : daOrigem.filter((entrada) => entrada.username === escolha.username);
  // A reserve copy never makes the choice ambiguous.
  const principais = doUtilizador.filter((entrada) => entrada.reserva !== true);
  const candidatas = principais.length > 0 ? principais : doUtilizador;
  if (candidatas.length === 1) return { ok: true, entrada: candidatas[0]! };
  if (candidatas.length === 0) return { ok: false, reason: "noLogin" };
  return {
    ok: false,
    reason: "ambiguous",
    usernames: candidatas.map((entrada) => entrada.username),
  };
};

export type Alteracao<C> =
  | { readonly ok: true; readonly cofre: C }
  | { readonly ok: false; readonly motivo: "nao-encontrada" | "duplicada" };

export const editarEntrada = <C extends Logins>(
  cofre: C,
  id: string,
  mudanca: { readonly username?: string | undefined; readonly password?: string | undefined },
  agora: number,
): Alteracao<C> => {
  const alvo = cofre.logins.find((entrada) => entrada.id === id);
  if (!alvo) return { ok: false, motivo: "nao-encontrada" };
  const username = mudanca.username ?? alvo.username;
  // Two equal logins on one origin would make choosing by user ambiguous.
  if (
    username !== alvo.username &&
    cofre.logins.some(
      (entrada) =>
        entrada !== alvo && entrada.origin === alvo.origin && entrada.username === username,
    )
  ) {
    return { ok: false, motivo: "duplicada" };
  }
  return {
    ok: true,
    cofre: {
      ...cofre,
      logins: cofre.logins.map((entrada) =>
        entrada === alvo ? loginMudado(entrada, mudanca, agora) : entrada,
      ),
    },
  };
};

export const apagarEntrada = <C extends Logins>(cofre: C, id: string): Alteracao<C> =>
  cofre.logins.some((entrada) => entrada.id === id)
    ? { ok: true, cofre: { ...cofre, logins: cofre.logins.filter((entrada) => entrada.id !== id) } }
    : { ok: false, motivo: "nao-encontrada" };

export const marcarNunca = <C extends Logins>(cofre: C, origin: string): C =>
  cofre.nunca.includes(origin) ? cofre : { ...cofre, nunca: [...cofre.nunca, origin] };

export const esquecerNunca = <C extends Logins>(cofre: C, origin: string): C => ({
  ...cofre,
  nunca: cofre.nunca.filter((candidata) => candidata !== origin),
});

export const marcarUsada = <C extends Logins>(cofre: C, id: string, agora: number): C => ({
  ...cofre,
  logins: cofre.logins.map((entrada) =>
    entrada.id === id ? { ...entrada, lastUsedAt: agora } : entrada,
  ),
});
