// Joca Studio — os tipos novos do cofre, puros: códigos de dois passos (RFC 6238), PINs, chaves de API
// e dados pessoais. Um valor só sai para preencher num site da lista do próprio item (origem exata)
// ou para o dono o ver; o que se mostra de um item nunca traz o valor. Mensagens sem valores.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- HMAC for one-time codes and synchronous ids.
import * as NodeCrypto from "node:crypto";
import * as Equal from "effect/Equal";

import type {
  JocaPersonalField,
  JocaPersonalValues,
  JocaVaultItem,
  JocaVaultItemRevealed,
  JocaVaultItemSaveInput,
} from "@t3tools/contracts";

import type { Lingua } from "../gasto/frases.ts";
import { comVersao, origemDeSite } from "./logins.ts";
import type { CofreGuardado, ItemGuardado, SegredoTotp, VersaoDoItem } from "./tipos.ts";

export const MAX_ITENS = 500;
const MAX_VALOR = 4000;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const CAMPOS: ReadonlyArray<JocaPersonalField> = [
  "name",
  "email",
  "phone",
  "nif",
  "address",
  "postalCode",
  "city",
  "country",
];

const deBase32 = (texto: string): Buffer | null => {
  const limpo = texto.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  let bits = 0;
  let valor = 0;
  const bytes: Array<number> = [];
  for (const letra of limpo) {
    const indice = BASE32.indexOf(letra);
    if (indice === -1) return null;
    valor = (valor << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((valor >> bits) & 255);
      valor &= (1 << bits) - 1;
    }
  }
  // The shortest key in use has 80 bits (10 bytes); less is a typing mistake.
  return bytes.length >= 10 ? Buffer.from(bytes) : null;
};

/** A setup key (base32) or an `otpauth://totp/` link; null when it is neither. */
export const lerSegredoTotp = (texto: string): SegredoTotp | null => {
  const escrito = texto.trim();
  if (!/^otpauth:/i.test(escrito)) {
    return deBase32(escrito) === null
      ? null
      : {
          chave: escrito.replace(/[\s-]/g, "").toUpperCase(),
          algoritmo: "sha1",
          digitos: 6,
          periodo: 30,
        };
  }
  let url: URL;
  try {
    url = new URL(escrito);
  } catch {
    return null;
  }
  const chave = url.searchParams.get("secret") ?? "";
  const algoritmo = (url.searchParams.get("algorithm") ?? "SHA1").toLowerCase().replace("-", "");
  const digitos = Number(url.searchParams.get("digits") ?? "6");
  const periodo = Number(url.searchParams.get("period") ?? "30");
  if (
    url.host.toLowerCase() !== "totp" ||
    deBase32(chave) === null ||
    (algoritmo !== "sha1" && algoritmo !== "sha256" && algoritmo !== "sha512") ||
    ![6, 7, 8].includes(digitos) ||
    !Number.isInteger(periodo) ||
    periodo < 15 ||
    periodo > 120
  ) {
    return null;
  }
  return { chave: chave.replace(/[\s-]/g, "").toUpperCase(), algoritmo, digitos, periodo };
};

export const codigoTotp = (
  segredo: SegredoTotp,
  agoraMs: number,
): { readonly codigo: string; readonly expiraEmMs: number } => {
  const passo = segredo.periodo * 1000;
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(agoraMs / passo)));
  const resumo = NodeCrypto.createHmac(segredo.algoritmo, deBase32(segredo.chave)!)
    .update(contador)
    .digest();
  const inicio = resumo[resumo.length - 1]! & 15;
  const numero = (resumo.readUInt32BE(inicio) & 0x7fffffff) % 10 ** segredo.digitos;
  return {
    codigo: String(numero).padStart(segredo.digitos, "0"),
    expiraEmMs: passo - (agoraMs % passo),
  };
};

const naoESite = (lingua: Lingua, escritos: ReadonlyArray<string>) =>
  lingua === "pt"
    ? `Não é o endereço de um site: ${escritos.map((escrito) => `«${escrito}»`).join(", ")}. Escreve-o como exemplo.pt.`
    : `Not a website address: ${escritos.map((escrito) => `“${escrito}”`).join(", ")}. Write it like example.com.`;

export const vistaDoItem = (item: ItemGuardado): JocaVaultItem => ({
  id: item.id,
  kind: item.kind,
  label: item.label,
  sites: item.sites,
  fields:
    item.kind === "personal" ? CAMPOS.filter((campo) => (item.dados[campo] ?? "") !== "") : [],
  createdAt: item.createdAt,
  updatedAt: item.updatedAt,
});

type Resultado<A> =
  | ({ readonly ok: true } & A)
  | { readonly ok: false; readonly motivo: "not-found" | "invalid"; readonly detalhe: string };
const invalido = (detalhe: string) => ({ ok: false, motivo: "invalid", detalhe }) as const;
const NAO_EXISTE = {
  ok: false,
  motivo: "not-found",
  detalhe: "The item does not exist.",
} as const;

const dadosDe = (
  antes: JocaPersonalValues,
  novos: JocaPersonalValues,
): JocaPersonalValues | null => {
  const dados: Partial<Record<JocaPersonalField, string>> = {};
  for (const campo of CAMPOS) {
    const valor = (novos[campo] ?? antes[campo] ?? "").trim();
    if (valor.length > 300) return null;
    if (valor !== "") dados[campo] = valor;
  }
  return Object.keys(dados).length === 0 ? null : dados;
};

/** What an item holds, as a version keeps it. */
export const conteudoDoItem = (item: ItemGuardado): Omit<VersaoDoItem, "ate"> => ({
  label: item.label,
  sites: item.sites,
  ...(item.kind === "totp"
    ? { totp: item.totp }
    : item.kind === "personal"
      ? { dados: item.dados }
      : { valor: item.valor }),
});

/** `novo` with what `antes` held kept, when anything that matters changed. */
export const itemMudado = (
  antes: ItemGuardado,
  novo: ItemGuardado,
  agoraIso: string,
): ItemGuardado => {
  const versao = conteudoDoItem(antes);
  return Equal.equals(versao, conteudoDoItem(novo))
    ? novo
    : { ...novo, anteriores: comVersao(antes.anteriores, { ate: agoraIso, ...versao }) };
};

export const guardarItem = <C extends Pick<CofreGuardado, "itens">>(
  cofre: C,
  input: JocaVaultItemSaveInput,
  agoraIso: string,
  novoId: () => string,
  lingua: Lingua = "en",
): Resultado<{ readonly cofre: C; readonly item: ItemGuardado }> => {
  const itens = cofre.itens ?? [];
  const atual = input.id === undefined ? undefined : itens.find((item) => item.id === input.id);
  if (input.id !== undefined && atual === undefined) return NAO_EXISTE;
  if (atual !== undefined && atual.kind !== input.kind) {
    return invalido("An item cannot change its kind.");
  }
  if (atual === undefined && itens.length >= MAX_ITENS) return invalido("Too many saved items.");
  const label = input.label.trim();
  if (label === "" || label.length > 80) return invalido("Give it a name of up to 80 characters.");
  const lidos = input.sites.map((escrito) => ({ escrito, origem: origemDeSite(escrito) }));
  const recusados = lidos.filter(({ origem }) => origem === null).map(({ escrito }) => escrito);
  if (recusados.length > 0) return invalido(naoESite(lingua, recusados));
  const comum = {
    id: atual?.id ?? novoId(),
    label,
    sites: [...new Set(lidos.flatMap(({ origem }) => (origem === null ? [] : [origem])))],
    createdAt: atual?.createdAt ?? agoraIso,
    updatedAt: agoraIso,
    ...(atual?.anteriores === undefined ? {} : { anteriores: atual.anteriores }),
  };
  let item: ItemGuardado;
  if (input.kind === "personal") {
    const dados = dadosDe(atual?.kind === "personal" ? atual.dados : {}, input.personal ?? {});
    if (dados === null) return invalido("Fill in at least one field, up to 300 characters each.");
    item = { ...comum, kind: "personal", dados };
  } else if (input.kind === "totp") {
    const guardado = atual?.kind === "totp" ? atual.totp : null;
    const totp = input.secret === undefined ? guardado : lerSegredoTotp(input.secret);
    if (totp === null) return invalido("That is not a setup key nor an otpauth link.");
    item = { ...comum, kind: "totp", totp };
  } else {
    const guardado = atual?.kind === "pin" || atual?.kind === "apiKey" ? atual.valor : "";
    const valor = (input.secret ?? guardado).trim();
    if (valor === "" || valor.length > MAX_VALOR)
      return invalido("The value is empty or too long.");
    item = { ...comum, kind: input.kind, valor };
  }
  if (atual !== undefined) item = itemMudado(atual, item, agoraIso);
  return {
    ok: true,
    item,
    cofre: {
      ...cofre,
      itens:
        atual === undefined
          ? [...itens, item]
          : itens.map((antigo) => (antigo === atual ? item : antigo)),
    },
  };
};

export const apagarItem = <C extends Pick<CofreGuardado, "itens">>(
  cofre: C,
  id: string,
): Resultado<{ readonly cofre: C; readonly item: ItemGuardado }> => {
  const item = cofre.itens?.find((candidato) => candidato.id === id);
  return item === undefined
    ? NAO_EXISTE
    : {
        ok: true,
        item,
        cofre: { ...cofre, itens: cofre.itens!.filter((outro) => outro !== item) },
      };
};

/** For its owner's eyes. The setup key of a code never comes out. */
export const mostrarItem = (item: ItemGuardado, agoraMs: number): JocaVaultItemRevealed => {
  switch (item.kind) {
    case "totp": {
      const { codigo, expiraEmMs } = codigoTotp(item.totp, agoraMs);
      return { secret: codigo, expiresInMs: expiraEmMs };
    }
    case "personal":
      return { personal: item.dados };
    default:
      return { secret: item.valor };
  }
};

export type ItemParaPreencher =
  | {
      readonly ok: true;
      readonly label: string;
      /** In the order asked; one without a name for a single-value item. */
      readonly valores: ReadonlyArray<string>;
      /** False for what is not secret on its own (city, country). */
      readonly segredos: ReadonlyArray<string>;
      /** The field of each of `segredos`. Absent from a machine that does not send it yet. */
      readonly campos?: ReadonlyArray<JocaPersonalField>;
      /** Personal data, which the rest of a site often shows back; anything else closes its whole domain. */
      readonly pessoal?: true;
    }
  | {
      readonly ok: false;
      readonly reason: "unavailable" | "noItem" | "siteNotAllowed" | "ambiguous" | "noField";
      readonly labels?: ReadonlyArray<string>;
    };

const SEM_SEGREDO: ReadonlySet<JocaPersonalField> = new Set(["city", "country"]);

export const escolherItem = (
  itens: ReadonlyArray<ItemGuardado>,
  pedido: {
    readonly kind: ItemGuardado["kind"];
    readonly origin: string;
    readonly nome?: string | undefined;
    readonly campos: ReadonlyArray<JocaPersonalField>;
  },
  agoraMs: number,
): ItemParaPreencher => {
  const nome = pedido.nome?.trim().toLowerCase();
  const doTipo = itens.filter(
    (item) =>
      item.kind === pedido.kind && (nome === undefined || item.label.toLowerCase() === nome),
  );
  if (doTipo.length === 0) return { ok: false, reason: "noItem" };
  const daqui = doTipo.filter((item) => item.sites.includes(pedido.origin));
  if (daqui.length === 0) return { ok: false, reason: "siteNotAllowed" };
  if (daqui.length > 1) {
    return { ok: false, reason: "ambiguous", labels: daqui.map((item) => item.label) };
  }
  const item = daqui[0]!;
  if (item.kind !== "personal") {
    const valor = item.kind === "totp" ? codigoTotp(item.totp, agoraMs).codigo : item.valor;
    return { ok: true, label: item.label, valores: [valor], segredos: [valor] };
  }
  const valores = pedido.campos.map((campo) => item.dados[campo] ?? "");
  const secretos = pedido.campos.filter((campo) => !SEM_SEGREDO.has(campo));
  return valores.length === 0 || valores.includes("")
    ? { ok: false, reason: "noField" }
    : {
        ok: true,
        label: item.label,
        valores,
        segredos: secretos.map((campo) => item.dados[campo]!),
        campos: secretos,
        pessoal: true,
      };
};
