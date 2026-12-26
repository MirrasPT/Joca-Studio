import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { ambienteDoGws, caminhoDaConta, executavelDoGws } from "../../conexoes/gws.ts";

const falha = (message: string) => new Error(message);
const Json = Schema.fromJsonString(Schema.Unknown);
const codificarJson = Schema.encodeEffect(Json);
const descodificarJson = Schema.decodeEffect(Json);
const escreverJson = (value: unknown) =>
  codificarJson(value).pipe(Effect.mapError(() => falha("Could not encode the consultation.")));

// JOCA: CONEXOES — any account of Settings → Connections; its folder comes from the id.
type Conta = string;
const GmailList = Schema.Struct({
  messages: Schema.optional(Schema.Array(Schema.Struct({ id: Schema.String }))),
  nextPageToken: Schema.optional(Schema.String),
});
const camposParteGmail = {
  mimeType: Schema.optional(Schema.String),
  filename: Schema.optional(Schema.String),
  body: Schema.optional(Schema.Struct({ data: Schema.optional(Schema.String) })),
};
interface ParteGmail {
  readonly mimeType?: string | undefined;
  readonly filename?: string | undefined;
  readonly body?: { readonly data?: string | undefined } | undefined;
  readonly parts?: ReadonlyArray<ParteGmail> | undefined;
}
const partesGmail = Schema.optional(Schema.Array(Schema.suspend(() => GmailPart)));
const GmailPart: Schema.Codec<ParteGmail> = Schema.Struct({
  ...camposParteGmail,
  parts: partesGmail,
});
const GmailMessage = Schema.Struct({
  id: Schema.String,
  snippet: Schema.optional(Schema.String),
  payload: Schema.optional(
    Schema.Struct({
      ...camposParteGmail,
      parts: partesGmail,
      headers: Schema.optional(
        Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
      ),
    }),
  ),
});
const descodificarListaGmail = Schema.decodeUnknownEffect(GmailList);
const descodificarMensagemGmail = Schema.decodeUnknownEffect(GmailMessage);

const correrGmail = (conta: Conta, operacao: "list" | "get", params: Record<string, unknown>) =>
  escreverJson({ ...params, userId: "me" }).pipe(
    Effect.flatMap((argumentos) =>
      correrGws(conta, ["gmail", "users", "messages", operacao, "--params", argumentos]),
    ),
    Effect.flatMap((stdout) => descodificarJson(stdout.slice(stdout.indexOf("{")))),
    Effect.mapError(() =>
      falha(
        `Could not read Gmail (${conta}). Check the gws installation and that account's sign-in.`,
      ),
    ),
  );

/** One gws command for one account; its output, or a failure that names the account. */
const correrGws = Effect.fn("JocaConsultas.correrGws")(function* (
  conta: Conta,
  args: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const configDir = yield* caminhoDaConta(conta);
  if (!(yield* fs.exists(configDir).pipe(Effect.orElseSucceed(() => false)))) {
    return yield* Effect.fail(
      falha(`No Google account "${conta}". See joca_consult connections for the linked ones.`),
    );
  }
  const env = yield* ambienteDoGws(configDir);
  const executavel = Option.getOrUndefined(yield* executavelDoGws);
  if (executavel === undefined)
    return yield* Effect.fail(falha("The gws executable was not found."));
  const comando = ChildProcess.make(executavel, args, {
    cwd: configDir,
    env,
    stdin: "ignore",
    stderr: "ignore",
    windowsHide: true,
  });
  return yield* Effect.gen(function* () {
    const processo = yield* spawner.spawn(comando);
    const stdout = yield* processo.stdout.pipe(
      Stream.decodeText(),
      Stream.runFoldEffect(
        () => "",
        (texto, parte) =>
          texto.length + parte.length > 2 * 1024 * 1024
            ? Effect.fail(falha("Gmail response too large."))
            : Effect.succeed(texto + parte),
      ),
    );
    if ((yield* processo.exitCode) !== 0) return yield* Effect.fail(falha("Gmail command failed."));
    return stdout;
  }).pipe(
    Effect.scoped,
    Effect.timeout("30 seconds"),
    Effect.mapError(() =>
      falha(`Gmail (${conta}) failed. Check the gws installation and that account's sign-in.`),
    ),
  );
});

const camposMensagem = (mensagem: typeof GmailMessage.Type) => {
  const header = (nome: string) =>
    mensagem.payload?.headers?.find(({ name }) => name.toLowerCase() === nome)?.value.slice(0, 500);
  return {
    id: mensagem.id,
    from: header("from"),
    subject: header("subject"),
    date: header("date"),
    snippet: mensagem.snippet?.slice(0, 500),
  };
};

const corpoGmail = (parte: ParteGmail | undefined, mime: string): string | undefined => {
  if (parte?.filename) return undefined;
  if (parte?.mimeType === mime && parte.body?.data) {
    return Buffer.from(parte.body.data, "base64url").toString("utf8").slice(0, 12_000);
  }
  for (const filha of parte?.parts ?? []) {
    const texto = corpoGmail(filha, mime);
    if (texto) return texto;
  }
};

const lerMensagem = (conta: Conta, id: string, format: "metadata" | "full") =>
  correrGmail(conta, "get", {
    id,
    format,
    ...(format === "metadata" ? { metadataHeaders: ["From", "Subject", "Date"] } : {}),
  }).pipe(
    Effect.flatMap(descodificarMensagemGmail),
    Effect.mapError(() => falha(`Could not read the Gmail message (${conta}).`)),
  );

export const pesquisarGmail = Effect.fn("JocaConsultas.pesquisarGmail")(function* (
  conta: Conta,
  q: string,
  pageToken?: string,
) {
  const pagina = yield* correrGmail(conta, "list", { q, maxResults: 10, pageToken }).pipe(
    Effect.flatMap((dados) =>
      descodificarListaGmail(dados).pipe(
        Effect.mapError(() => falha("Unexpected Gmail search response.")),
      ),
    ),
  );
  const mensagens = yield* Effect.forEach(
    (pagina.messages ?? []).slice(0, 10),
    ({ id }) =>
      lerMensagem(conta, id, "metadata").pipe(
        Effect.map(camposMensagem),
        Effect.orElseSucceed(() => ({ id, unreadable: true })),
      ),
    { concurrency: 4 },
  );
  return yield* escreverJson({
    account: conta,
    messages: mensagens,
    nextPageToken: pagina.nextPageToken,
  });
});

export const consultarGmail = Effect.fn("JocaConsultas.consultarGmail")(function* (
  conta: Conta,
  id: string,
) {
  const mensagem = yield* lerMensagem(conta, id, "full");
  return yield* escreverJson({
    ...camposMensagem(mensagem),
    account: conta,
    body: corpoGmail(mensagem.payload, "text/plain") ?? corpoGmail(mensagem.payload, "text/html"),
  });
});

export interface EnvioGmail {
  readonly to?: string | undefined;
  readonly subject?: string | undefined;
  readonly replyTo?: string | undefined;
  readonly body: string;
  readonly cc?: string | undefined;
  readonly bcc?: string | undefined;
  readonly html?: boolean | undefined;
  readonly draft?: boolean | undefined;
}

/** Sends, replies (in the same thread) or saves a draft through gws's own helpers. */
export const enviarGmail = Effect.fn("JocaConsultas.enviarGmail")(function* (
  conta: Conta,
  envio: EnvioGmail,
) {
  if (envio.replyTo === undefined && (envio.to === undefined || envio.subject === undefined)) {
    return yield* Effect.fail(falha("A new email needs to and subject; a reply needs replyTo."));
  }
  const opcional = (nome: string, valor: string | undefined) =>
    valor === undefined ? [] : [nome, valor];
  const args = [
    "gmail",
    ...(envio.replyTo === undefined
      ? ["+send", "--to", envio.to!, "--subject", envio.subject!]
      : ["+reply", "--message-id", envio.replyTo, ...opcional("--to", envio.to)]),
    "--body",
    envio.body,
    ...opcional("--cc", envio.cc),
    ...opcional("--bcc", envio.bcc),
    ...(envio.html === true ? ["--html"] : []),
    ...(envio.draft === true ? ["--draft"] : []),
  ];
  const saida = yield* correrGws(conta, args);
  return `${envio.draft === true ? "Draft saved" : "Sent"} (${conta}).\n${saida.slice(0, 2000)}`;
});

export type MudancaGmail = "mark_read" | "mark_unread" | "archive" | "trash" | "untrash";
const ETIQUETAS: Record<
  "mark_read" | "mark_unread" | "archive",
  Record<string, ReadonlyArray<string>>
> = {
  mark_read: { removeLabelIds: ["UNREAD"] },
  mark_unread: { addLabelIds: ["UNREAD"] },
  archive: { removeLabelIds: ["INBOX"] },
};

/** Changes messages one by one; trash keeps them 30 days in Gmail's bin, never a hard delete. */
export const mudarGmail = Effect.fn("JocaConsultas.mudarGmail")(function* (
  conta: Conta,
  ids: ReadonlyArray<string>,
  mudanca: MudancaGmail,
) {
  const resultados = yield* Effect.forEach(
    ids,
    (id) =>
      Effect.gen(function* () {
        const params = yield* escreverJson({ userId: "me", id });
        const args =
          mudanca === "trash" || mudanca === "untrash"
            ? ["gmail", "users", "messages", mudanca, "--params", params]
            : [
                "gmail",
                "users",
                "messages",
                "modify",
                "--params",
                params,
                "--json",
                yield* escreverJson(ETIQUETAS[mudanca]),
              ];
        yield* correrGws(conta, args);
        return `${id}: ok`;
      }).pipe(Effect.orElseSucceed(() => `${id}: failed`)),
    { concurrency: 4 },
  );
  return `${mudanca} (${conta})\n${resultados.join("\n")}`;
});
