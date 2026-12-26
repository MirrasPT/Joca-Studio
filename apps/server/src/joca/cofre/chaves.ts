// Joca Studio — «use the key X for this»: server code gets a saved API key only inside the work it asks
// for, and what comes out of that work never carries it. Pure; the service method is `usarChave`.
import * as Cause from "effect/Cause";
import type * as Schema from "effect/Schema";

import { TAPADO } from "./navegador/redigir.ts";

const MAX_DETALHE = 300;

/** The key as it is, in JSON, and inside a base64 text such as `Authorization: Basic`. */
const formasExatas = (chave: string): ReadonlyArray<string> => {
  const base64 =
    chave.length < 6
      ? []
      : [0, 1, 2].flatMap((antes) => {
          // Only the characters that depend on the key alone, wherever it starts.
          const lido = Buffer.from("\0".repeat(antes) + chave)
            .toString("base64")
            .slice(antes === 0 ? 0 : antes + 1)
            .replace(/.=+$/, "");
          return [lido, lido.replaceAll("+", "-").replaceAll("/", "_")];
        });
  return [chave, JSON.stringify(chave).slice(1, -1), ...base64];
};

const ENTIDADES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

/** In a URL, a form, hexadecimal or HTML, where capitals do not count. */
const formasCodificadas = (chave: string): ReadonlyArray<string> => {
  const url = encodeURIComponent(chave);
  const estrita = url.replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const formulario = new URLSearchParams({ k: chave }).toString().slice(2);
  const html = (apostrofo: string) => chave.replace(/[&<>"']/g, (c) => ENTIDADES[c] ?? apostrofo);
  const codigos = Array.from(chave, (c) => c.codePointAt(0)!);
  return [
    url,
    estrita,
    formulario,
    Buffer.from(chave).toString("hex"),
    html("&#39;"),
    html("&#x27;"),
    html("&apos;"),
    codigos.map((n) => `&#${n};`).join(""),
    codigos.map((n) => `&#x${n.toString(16)};`).join(""),
  ];
};

const maisCompridas = (formas: ReadonlyArray<string>) =>
  [...new Set(formas)].sort((a, b) => b.length - a.length);

/** Cannot undo what the work itself transforms, such as a digest of the key or its characters apart. */
export const semChave = (chave: string) => {
  const exatas = maisCompridas(formasExatas(chave));
  // Those equal to the key itself stay with the exact ones: a key is not matched in other capitals.
  const codificadas = maisCompridas(formasCodificadas(chave)).filter((forma) => forma !== chave);
  const semCapitais =
    codificadas.length === 0
      ? null
      : new RegExp(
          codificadas.map((forma) => forma.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
          "gi",
        );
  const texto = (escrito: string) =>
    exatas.reduce(
      (limpo, forma) => limpo.replaceAll(forma, TAPADO),
      semCapitais === null ? escrito : escrito.replace(semCapitais, () => TAPADO),
    );
  const limpar = (valor: Schema.Json): Schema.Json => {
    if (typeof valor === "string") return texto(valor);
    if (Array.isArray(valor)) return valor.map(limpar);
    if (typeof valor !== "object" || valor === null) return valor;
    return Object.fromEntries(
      Object.entries(valor).map(([nome, item]) => [texto(nome), limpar(item)]),
    );
  };
  /** Only the message: a cause or a stack may hold the whole request. */
  const falha = (causa: Cause.Cause<unknown>): string => {
    const erro = Cause.squash(causa);
    return texto(erro instanceof Error ? erro.message : "The work failed.").slice(0, MAX_DETALHE);
  };
  return { limpar, falha };
};
