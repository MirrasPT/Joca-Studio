// JOCA: JOCA-V2 — verificação «webhook»: um endereço JSON ou RSS do dono (encomendas, formulários,
// alertas). Só http(s), com tempo e tamanho limitados; o segredo vem do cofre e nunca sai em erros.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- sha256 síncrono numa função pura.
import * as NodeCrypto from "node:crypto";

import type { JocaRoutineCheck } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { ErroDaVerificacao, JOCA_MENSAGEM_MAX } from "../regras.ts";
import type { ItemNovo } from "../tipos.ts";
import type { ResultadoDaVerificacao } from "./index.ts";
import { textoDaPagina } from "./pagina.ts";

const eErroDaVerificacao = Schema.is(ErroDaVerificacao);
const lerJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const WEBHOOK_MAX_BYTES = 1_000_000;
const WEBHOOK_TEMPO = "20 seconds";
const WEBHOOK_ENTRADAS_MAX = 300;
const WEBHOOK_VISTOS_MAX = 400;
/** A routine reads only vault secrets under this prefix, never the server's own. */
const PREFIXO_DO_COFRE = "joca-webhook-";

type CheckWebhook = Extract<JocaRoutineCheck, { kind: "webhook" }>;
interface EstadoDoWebhook {
  /** Short hashes of the ids already seen, newest first. */
  readonly vistos: ReadonlyArray<string>;
}

const erro = (detalhe: string) => new ErroDaVerificacao({ detalhe });
const hash = (texto: string) => NodeCrypto.createHash("sha256").update(texto).digest("hex");

const lerEstado = (estado: unknown): EstadoDoWebhook | null =>
  typeof estado === "object" &&
  estado !== null &&
  Array.isArray((estado as EstadoDoWebhook).vistos) &&
  (estado as EstadoDoWebhook).vistos.every((id) => typeof id === "string")
    ? (estado as EstadoDoWebhook)
    : null;

const caminho = (valor: unknown, pontos: string | undefined): unknown =>
  (pontos ?? "")
    .split(".")
    .filter((parte) => parte.length > 0)
    .reduce<unknown>(
      (atual, parte) =>
        typeof atual === "object" && atual !== null
          ? (atual as Record<string, unknown>)[parte]
          : undefined,
      valor,
    );

/** The items of a JSON body: the list at `itemsPath`, each id at `idPath` (or a hash of the item). */
export function itensDoJson(check: CheckWebhook, corpo: unknown): ReadonlyArray<ItemNovo> | null {
  const lista = caminho(corpo, check.itemsPath);
  if (!Array.isArray(lista)) return null;
  return lista.slice(0, WEBHOOK_ENTRADAS_MAX).map((item) => {
    const id = caminho(item, check.idPath ?? "id");
    const texto = JSON.stringify(item) ?? "";
    return {
      id: `webhook:${typeof id === "string" || typeof id === "number" ? String(id).slice(0, 200) : hash(texto).slice(0, 16)}`,
      resumo: texto.slice(0, 500),
    };
  });
}

const etiqueta = (xml: string, nome: string): string | undefined => {
  const achado = new RegExp(`<${nome}\\b[^>]*>([\\s\\S]*?)</${nome}\\s*>`, "i").exec(xml)?.[1];
  if (achado === undefined) return undefined;
  const texto = textoDaPagina(achado.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1"));
  return texto.length === 0 ? undefined : texto;
};

/** The items of an RSS or Atom feed; the id is the guid (Atom: id) or else the link. */
export function itensDoRss(xml: string): ReadonlyArray<ItemNovo> {
  const entradas = xml.match(/<(item|entry)\b[\s\S]*?<\/\1\s*>/gi) ?? [];
  return entradas.slice(0, WEBHOOK_ENTRADAS_MAX).map((entrada) => {
    const link =
      etiqueta(entrada, "link") ?? /<link\b[^>]*\bhref="([^"]+)"/i.exec(entrada)?.[1] ?? undefined;
    const id = etiqueta(entrada, "guid") ?? etiqueta(entrada, "id") ?? link ?? hash(entrada);
    const titulo = etiqueta(entrada, "title");
    const resumo =
      etiqueta(entrada, "description") ?? etiqueta(entrada, "summary") ?? titulo ?? link ?? "";
    return {
      id: `webhook:${id.slice(0, 200)}`,
      ...(titulo === undefined ? {} : { assunto: titulo.slice(0, 300) }),
      resumo: resumo.slice(0, 500),
    };
  });
}

/** Fires with the items not seen before; the first run only remembers them. */
export function compararWebhook(
  estado: unknown,
  itens: ReadonlyArray<ItemNovo>,
): ResultadoDaVerificacao {
  const anterior = lerEstado(estado);
  const vistos = new Set(anterior?.vistos ?? []);
  const curto = (item: ItemNovo) => hash(item.id).slice(0, 12);
  const novos = anterior === null ? [] : itens.filter((item) => !vistos.has(curto(item)));
  const state: EstadoDoWebhook = {
    vistos: [...new Set([...itens.map(curto), ...(anterior?.vistos ?? [])])].slice(
      0,
      WEBHOOK_VISTOS_MAX,
    ),
  };
  if (novos.length === 0) return { fire: false, state };
  return {
    fire: true,
    state,
    message: novos
      .map((item) => (item.assunto === undefined ? item.resumo : `${item.assunto}\n${item.resumo}`))
      .join("\n---\n")
      .slice(0, JOCA_MENSAGEM_MAX),
    itens: novos,
  };
}

const NOME_DE_SEGREDO = /^[A-Za-z0-9._-]{1,120}$/;
const NOME_DE_HEADER = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,120}$/;
const VALOR_DE_HEADER = /^[\x20-\x7e]{1,4096}$/;

/** The header that carries the secret, or `missing` when the vault has none under that name. */
const cabecalhoDoSegredo = Effect.fn("cabecalhoDoSegredo")(function* (check: CheckWebhook) {
  if (check.secretName === undefined) return null;
  if (!NOME_DE_SEGREDO.test(check.secretName)) {
    return yield* erro("o nome do segredo só pode ter letras, números, «.», «_» e «-»");
  }
  const nome = check.secretHeader ?? "Authorization";
  if (!NOME_DE_HEADER.test(nome)) return yield* erro("o nome do header não é válido");
  const guardado = yield* ServerSecretStore.ServerSecretStore.use((s) =>
    s.get(`${PREFIXO_DO_COFRE}${check.secretName}`),
  ).pipe(Effect.mapError(() => erro("não foi possível ler o segredo do cofre")));
  if (Option.isNone(guardado)) return "missing" as const;
  const segredo = new TextDecoder().decode(guardado.value).trim();
  if (!VALOR_DE_HEADER.test(segredo)) return yield* erro("o segredo guardado não serve de header");
  return {
    nome,
    valor: check.secretHeader === undefined ? `Bearer ${segredo}` : segredo,
  };
});

export const verificarWebhook = Effect.fn("verificarWebhook")(
  function* (check: CheckWebhook, estado: unknown) {
    const url = URL.canParse(check.url) ? new URL(check.url) : null;
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
      return yield* erro("o endereço não é http(s)");
    }
    const cabecalho = yield* cabecalhoDoSegredo(check);
    if (cabecalho === "missing") {
      return { fire: false, bloqueio: "missing-credential" } satisfies ResultadoDaVerificacao;
    }
    const http = yield* HttpClient.HttpClient;
    let pedido = HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader(
        "accept",
        check.format === "json"
          ? "application/json"
          : "application/rss+xml, application/atom+xml, application/xml, text/xml",
      ),
    );
    if (cabecalho !== null) {
      pedido = HttpClientRequest.setHeader(pedido, cabecalho.nome, cabecalho.valor);
    }
    const resposta = yield* http.execute(pedido).pipe(
      // A redirect could carry the secret to another host.
      cabecalho === null
        ? (efeito) => efeito
        : Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.withTracerEnabled(false),
    );
    if (resposta.status < 200 || resposta.status >= 300) {
      return yield* erro(`o endereço respondeu ${resposta.status}`);
    }
    let lidos = 0;
    const partes = yield* resposta.stream.pipe(
      Stream.takeUntil((parte) => {
        lidos += parte.length;
        return lidos > WEBHOOK_MAX_BYTES;
      }),
      Stream.runCollect,
    );
    if (lidos > WEBHOOK_MAX_BYTES) return yield* erro("a resposta passa de 1 MB");
    const corpo = Buffer.concat(partes).toString("utf8");
    if (check.format === "rss") return compararWebhook(estado, itensDoRss(corpo));
    const json = yield* lerJson(corpo).pipe(Effect.mapError(() => erro("a resposta não é JSON")));
    const itens = itensDoJson(check, json);
    if (itens === null) {
      return yield* erro(
        check.itemsPath === undefined
          ? "a resposta não é uma lista"
          : `o caminho «${check.itemsPath}» não dá uma lista`,
      );
    }
    return compararWebhook(estado, itens);
  },
  Effect.mapError((causa) =>
    eErroDaVerificacao(causa) ? causa : erro("não foi possível ler o endereço"),
  ),
  Effect.timeoutOrElse({
    duration: WEBHOOK_TEMPO,
    orElse: () => Effect.fail(erro("o endereço não respondeu em 20 s")),
  }),
);
