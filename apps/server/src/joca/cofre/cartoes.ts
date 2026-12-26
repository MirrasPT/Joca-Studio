// JOCA: COFRE-SRV — regras puras dos cartões: validar à mão (os erros nunca citam o valor), marca,
// últimos 4, procurar pela pista do JOCA e reconhecer o número de um cartão guardado num texto.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside a pure helper.
import * as NodeCrypto from "node:crypto";

import type { CartaoGuardado } from "./tipos.ts";

export interface CartaoValidado {
  readonly label: string;
  readonly holder: string;
  readonly number: string;
  readonly cvc: string;
  readonly expMonth: number;
  readonly expYear: number;
  readonly brand: string;
  readonly last4: string;
}

export type Validacao =
  | { readonly ok: true; readonly cartao: CartaoValidado }
  | {
      readonly ok: false;
      readonly campo: "label" | "holder" | "number" | "expiry" | "cvc";
      readonly motivo: string;
    };

const ANOS_DE_VALIDADE = 30;

const soDigitos = (texto: string): string => texto.replace(/[\s.-]/g, "");

const luhn = (digitos: string): boolean => {
  let soma = 0;
  for (let i = 0; i < digitos.length; i++) {
    let digito = digitos.charCodeAt(digitos.length - 1 - i) - 48;
    if (i % 2 === 1) {
      digito *= 2;
      if (digito > 9) digito -= 9;
    }
    soma += digito;
  }
  return soma % 10 === 0;
};

export const marca = (numero: string): string => {
  if (/^4/.test(numero)) return "Visa";
  if (/^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)/.test(numero)) return "Mastercard";
  if (/^3[47]/.test(numero)) return "American Express";
  if (/^(6011|65|64[4-9])/.test(numero)) return "Discover";
  return "Cartão";
};

const numeroValido = (numero: string) =>
  /^\d{12,19}$/.test(numero) && !/^(\d)\1+$/.test(numero) && luhn(numero);

const ano = (texto: string): number | null => {
  const limpo = texto.trim();
  if (/^\d{2}$/.test(limpo)) return 2000 + Number(limpo);
  return /^\d{4}$/.test(limpo) ? Number(limpo) : null;
};

export const validarCartao = (
  input: {
    readonly label: string;
    readonly holder: string;
    readonly number: string;
    readonly expMonth: string;
    readonly expYear: string;
    readonly cvc: string;
  },
  agora: Date,
): Validacao => {
  const label = input.label.trim();
  if (label.length > 80) return { ok: false, campo: "label", motivo: "The name is too long." };
  const holder = input.holder.trim();
  if (holder.length > 100) {
    return { ok: false, campo: "holder", motivo: "The cardholder name is too long." };
  }
  const number = soDigitos(input.number);
  if (!numeroValido(number)) {
    return { ok: false, campo: "number", motivo: "The card number isn't valid." };
  }
  const mesTexto = input.expMonth.trim();
  const expMonth = /^\d{1,2}$/.test(mesTexto) ? Number(mesTexto) : 0;
  const expYear = ano(input.expYear);
  if (expMonth < 1 || expMonth > 12 || expYear === null) {
    return { ok: false, campo: "expiry", motivo: "The expiry date isn't valid." };
  }
  const anoAtual = agora.getUTCFullYear();
  const mesAtual = agora.getUTCMonth() + 1;
  if (expYear < anoAtual || (expYear === anoAtual && expMonth < mesAtual)) {
    return { ok: false, campo: "expiry", motivo: "The card has expired." };
  }
  if (expYear > anoAtual + ANOS_DE_VALIDADE) {
    return { ok: false, campo: "expiry", motivo: "The expiry date isn't valid." };
  }
  const cvc = input.cvc.trim();
  if (!/^\d{3,4}$/.test(cvc))
    return { ok: false, campo: "cvc", motivo: "The CVC has 3 or 4 digits." };
  const brand = marca(number);
  return {
    ok: true,
    cartao: {
      label: label === "" ? brand : label,
      holder,
      number,
      cvc,
      expMonth,
      expYear,
      brand,
      last4: number.slice(-4),
    },
  };
};

/** "Visa ••4242 (Pessoal)". */
export const MAX_CARTOES = 20;

export const resumoDoCartao = (cartao: Pick<CartaoGuardado, "brand" | "last4" | "label">): string =>
  `${cartao.brand} ••${cartao.last4}${cartao.label === "" || cartao.label === cartao.brand ? "" : ` (${cartao.label})`}`;

type CartaoVisivel = Pick<CartaoGuardado, "id" | "brand" | "last4" | "label">;

export type Procura<C extends CartaoVisivel> =
  | { readonly ok: true; readonly cartao: C }
  | { readonly ok: false; readonly lista: string };

/** By id, last 4 digits or part of the name; none or several → the list JOCA may choose from. */
export const procurarCartao = <C extends CartaoVisivel>(
  cartoes: ReadonlyArray<C>,
  pista: string,
): Procura<C> => {
  const alvo = pista.trim().toLowerCase();
  const porId = cartoes.find((cartao) => cartao.id === pista.trim());
  const candidatos =
    porId !== undefined
      ? [porId]
      : /^\d{4}$/.test(alvo)
        ? cartoes.filter((cartao) => cartao.last4 === alvo)
        : alvo === ""
          ? cartoes.length === 1
            ? cartoes
            : []
          : cartoes.filter(
              (cartao) =>
                cartao.label.toLowerCase().includes(alvo) || cartao.brand.toLowerCase() === alvo,
            );
  if (candidatos.length === 1) return { ok: true, cartao: candidatos[0]! };
  return {
    ok: false,
    lista: cartoes.length === 0 ? "none" : cartoes.map(resumoDoCartao).join(", "),
  };
};

const GRUPOS = /(?<!\d)\d+(?:[ .-]\d+)*(?!\d)/g;

/**
 * 12–19 digits with at most 3 separators (space, hyphen, dot) that pass Luhn. Every run of
 * contiguous digit groups is tried, so digits after a card ("4242… 987") cannot hide it.
 */
export const digitosCandidatos = (texto: string): ReadonlyArray<string> => {
  const encontrados = new Set<string>();
  for (const match of texto.matchAll(GRUPOS)) {
    const grupos = match[0].split(/[ .-]/);
    for (let inicio = 0; inicio < grupos.length; inicio++) {
      let digitos = "";
      for (let fim = inicio; fim < grupos.length && fim - inicio <= 3; fim++) {
        digitos += grupos[fim];
        if (digitos.length > 19) break;
        if (digitos.length >= 12 && luhn(digitos)) encontrados.add(digitos);
      }
    }
  }
  return [...encontrados];
};

export const hashDoNumero = (digitos: string): string =>
  NodeCrypto.createHash("sha256").update(digitos, "utf8").digest("hex");
