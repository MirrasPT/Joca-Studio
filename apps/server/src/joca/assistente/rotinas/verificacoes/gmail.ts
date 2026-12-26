// JOCA: JOCA-V2 — verificação «gmail»: as contas Gmail já ligadas ao `joca_consult` (gws), só leitura.
// Guarda os ids já vistos; a primeira corrida só os memoriza.
import type { JocaRoutineCheck } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { pesquisarGmail } from "../../chefe/consultas.ts";
import { ErroDaVerificacao, JOCA_MENSAGEM_MAX } from "../regras.ts";
import type { ResultadoDaVerificacao } from "./index.ts";

const GMAIL_VISTOS_MAX = 200;
const GMAIL_PAGINAS_MAX = 3;
const GMAIL_TEMPO = "90 seconds";

type CheckGmail = Extract<JocaRoutineCheck, { kind: "gmail" }>;
interface EstadoDoGmail {
  readonly vistos: ReadonlyArray<string>;
}
export interface MensagemGmail {
  readonly id: string;
  readonly de: string;
  readonly assunto: string;
  readonly em: string;
  readonly trecho: string;
}

const PaginaGmail = Schema.fromJsonString(
  Schema.Struct({
    messages: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        from: Schema.optional(Schema.String),
        subject: Schema.optional(Schema.String),
        date: Schema.optional(Schema.String),
        snippet: Schema.optional(Schema.String),
        unreadable: Schema.optional(Schema.Boolean),
      }),
    ),
    nextPageToken: Schema.optional(Schema.String),
  }),
);
const lerPagina = Schema.decodeUnknownEffect(PaginaGmail);

/** The owner's query (or the inbox), kept to the last two days so old mail never comes back. */
export const pesquisaDoGmail = (check: CheckGmail): string =>
  `${check.query === undefined ? "in:inbox" : `(${check.query})`} newer_than:2d`;

const lerEstado = (estado: unknown): EstadoDoGmail | null =>
  typeof estado === "object" &&
  estado !== null &&
  Array.isArray((estado as EstadoDoGmail).vistos) &&
  (estado as EstadoDoGmail).vistos.every((id) => typeof id === "string")
    ? (estado as EstadoDoGmail)
    : null;

const textoDasMensagens = (mensagens: ReadonlyArray<MensagemGmail>): string =>
  mensagens
    .map((m) => [`De: ${m.de}`, `Assunto: ${m.assunto}`, `Data: ${m.em}`, m.trecho].join("\n"))
    .join("\n---\n")
    .slice(0, JOCA_MENSAGEM_MAX);

/** Fires with the messages not seen before; the first run only remembers them. */
export function compararGmail(
  estado: unknown,
  mensagens: ReadonlyArray<MensagemGmail>,
): ResultadoDaVerificacao {
  const anterior = lerEstado(estado);
  const vistos = new Set(anterior?.vistos ?? []);
  const novas = anterior === null ? [] : mensagens.filter((m) => !vistos.has(m.id));
  const state: EstadoDoGmail = {
    vistos: [...new Set([...mensagens.map((m) => m.id), ...(anterior?.vistos ?? [])])].slice(
      0,
      GMAIL_VISTOS_MAX,
    ),
  };
  if (novas.length === 0) return { fire: false, state };
  return {
    fire: true,
    state,
    message: textoDasMensagens(novas),
    itens: novas.map((m) => ({
      id: `gmail:${m.id}`,
      de: m.de,
      assunto: m.assunto,
      resumo: m.trecho,
    })),
  };
}

export const verificarGmail = Effect.fn("verificarGmail")(
  function* (check: CheckGmail, estado: unknown) {
    const q = pesquisaDoGmail(check);
    const anterior = lerEstado(estado);
    const vistos = new Set(anterior?.vistos ?? []);
    const mensagens: Array<MensagemGmail> = [];
    let pageToken: string | undefined;
    for (let pagina = 0; pagina < GMAIL_PAGINAS_MAX; pagina++) {
      const lida = yield* pesquisarGmail(check.account, q, pageToken).pipe(
        Effect.flatMap(lerPagina),
      );
      for (const m of lida.messages) {
        // An unreadable message stays unseen, so the next run tries it again.
        if (m.unreadable === true) continue;
        mensagens.push({
          id: m.id,
          de: m.from ?? "",
          assunto: m.subject ?? "",
          em: m.date ?? "",
          trecho: m.snippet ?? "",
        });
      }
      // Another page only while everything on this one is new.
      pageToken = lida.nextPageToken;
      if (
        anterior === null ||
        pageToken === undefined ||
        lida.messages.some(({ id }) => vistos.has(id))
      ) {
        break;
      }
    }
    return compararGmail(estado, mensagens);
  },
  Effect.mapError(
    (cause) =>
      new ErroDaVerificacao({
        detalhe: "não foi possível ler o Gmail; confirma o gws e a sessão dessa conta",
        cause,
      }),
  ),
  Effect.timeoutOrElse({
    duration: GMAIL_TEMPO,
    orElse: () => Effect.fail(new ErroDaVerificacao({ detalhe: "o Gmail não respondeu a tempo" })),
  }),
);
