// JOCA: ROT — verificação «página»: lê o texto de uma página e compara com a corrida anterior.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- sha256 síncrono numa função pura.
import * as NodeCrypto from "node:crypto";

import type { JocaRoutineCheck } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import { ErroDaVerificacao, JOCA_MENSAGEM_MAX } from "../regras.ts";
import type { ResultadoDaVerificacao } from "./index.ts";

const eErroDaVerificacao = Schema.is(ErroDaVerificacao);

const PAGINA_MAX_BYTES = 1_000_000;
const PAGINA_MAX_TEXTO = 20_000;
const PAGINA_TEMPO = "20 seconds";

type CheckPagina = Extract<JocaRoutineCheck, { kind: "page" }>;
interface EstadoDaPagina {
  readonly hash: string;
  readonly trecho: string;
  readonly contem?: boolean;
}

const ENTIDADES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function textoDaPagina(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#\d+|[a-z]+);/gi, (inteira, nome: string) =>
      nome.startsWith("#")
        ? String.fromCodePoint(Number(nome.slice(1)))
        : (ENTIDADES[nome.toLowerCase()] ?? inteira),
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, PAGINA_MAX_TEXTO);
}

const lerEstado = (estado: unknown): EstadoDaPagina | null =>
  typeof estado === "object" &&
  estado !== null &&
  typeof (estado as EstadoDaPagina).hash === "string"
    ? (estado as EstadoDaPagina)
    : null;

/** The first run only remembers the page; with `contains`, fires when the text starts containing it. */
export function compararPagina(
  check: CheckPagina,
  estado: unknown,
  texto: string,
): ResultadoDaVerificacao {
  const anterior = lerEstado(estado);
  const hash = NodeCrypto.createHash("sha256").update(texto).digest("hex");
  const contem =
    check.contains === undefined
      ? undefined
      : texto.toLowerCase().includes(check.contains.toLowerCase());
  const novo: EstadoDaPagina = {
    hash,
    trecho: texto.slice(0, 500),
    ...(contem === undefined ? {} : { contem }),
  };
  const fire =
    anterior !== null &&
    (contem === undefined ? anterior.hash !== hash : contem && anterior.contem !== true);
  return fire
    ? {
        fire,
        state: novo,
        message: `A página ${check.url} mudou.\n${texto.slice(0, JOCA_MENSAGEM_MAX)}`,
      }
    : { fire, state: novo };
}

export const verificarPagina = Effect.fn("verificarPagina")(
  function* (check: CheckPagina, estado: unknown) {
    const url = URL.canParse(check.url) ? new URL(check.url) : null;
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
      return yield* new ErroDaVerificacao({ detalhe: "o endereço da página não é http(s)" });
    }
    const http = yield* HttpClient.HttpClient;
    const resposta = yield* http.execute(HttpClientRequest.get(url));
    if (resposta.status < 200 || resposta.status >= 300) {
      return yield* new ErroDaVerificacao({ detalhe: `a página respondeu ${resposta.status}` });
    }
    let lidos = 0;
    const partes = yield* resposta.stream.pipe(
      Stream.takeUntil((parte) => {
        lidos += parte.length;
        return lidos >= PAGINA_MAX_BYTES;
      }),
      Stream.runCollect,
    );
    const html = Buffer.concat(partes).subarray(0, PAGINA_MAX_BYTES).toString("utf8");
    return compararPagina(check, estado, textoDaPagina(html));
  },
  Effect.mapError((erro) =>
    eErroDaVerificacao(erro)
      ? erro
      : new ErroDaVerificacao({ detalhe: "não foi possível ler a página" }),
  ),
  Effect.timeoutOrElse({
    duration: PAGINA_TEMPO,
    orElse: () => Effect.fail(new ErroDaVerificacao({ detalhe: "a página não respondeu em 20 s" })),
  }),
);
