// JOCA: ROT — verificação «email»: IMAP só de leitura (EXAMINE e BODY.PEEK, nunca SELECT nem STORE).
// Gmail: imap.gmail.com:993 com palavra-passe de app (verificado 2026-11-30:
// https://developers.google.com/workspace/gmail/imap/imap-smtp).
import type { JocaRoutineCheck } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { ErroDaVerificacao, JOCA_MENSAGEM_MAX } from "../regras.ts";
import { JOCA_SECRET_NAMES } from "../tipos.ts";
import {
  abrirSessaoImap,
  citar,
  ErroImap,
  lerCabecalhos,
  lerExamine,
  lerFetch,
  lerSearch,
} from "./imap.ts";
import type { ContextoDaVerificacao, EmailLido, ResultadoDaVerificacao } from "./index.ts";
import { textoDaPagina } from "./pagina.ts";

const IMAP_PORTA = 993;
const EMAIL_TEMPO = "30 seconds";
const EMAILS_POR_CORRIDA = 20;
const PRECISAM_MAX = 20;
const PRECISAM_DURAM_MS = 24 * 60 * 60 * 1000;

type CheckEmail = Extract<JocaRoutineCheck, { kind: "email" }>;
export interface EmailQuePrecisa {
  readonly de: string;
  readonly assunto: string;
  readonly em: string;
}
export interface EstadoDoEmail {
  readonly uidValidity: number;
  readonly ultimoUid: number;
  readonly precisam: ReadonlyArray<EmailQuePrecisa>;
}
interface CredencialEmail {
  readonly user: string;
  readonly appPassword: string;
  readonly host: string;
}

export const lerEstadoDoEmail = (estado: unknown): EstadoDoEmail | null =>
  typeof estado === "object" &&
  estado !== null &&
  typeof (estado as EstadoDoEmail).uidValidity === "number" &&
  typeof (estado as EstadoDoEmail).ultimoUid === "number"
    ? {
        ...(estado as EstadoDoEmail),
        precisam: Array.isArray((estado as EstadoDoEmail).precisam)
          ? (estado as EstadoDoEmail).precisam
          : [],
      }
    : null;

function lerCredencial(bytes: Uint8Array): CredencialEmail | null {
  try {
    const valor = JSON.parse(new TextDecoder().decode(bytes)) as Partial<CredencialEmail>;
    return typeof valor.user === "string" &&
      typeof valor.appPassword === "string" &&
      typeof valor.host === "string"
      ? { user: valor.user, appPassword: valor.appPassword, host: valor.host }
      : null;
  } catch {
    return null;
  }
}

/** New emails since `desde`; with no usable `desde`, only where the inbox ends now. */
export const lerCaixa = Effect.fn("lerCaixa")(function* (
  credencial: CredencialEmail,
  desde: { readonly uidValidity: number; readonly ultimoUid: number } | null,
) {
  const utilizador = citar(credencial.user);
  const palavraPasse = citar(credencial.appPassword);
  if (utilizador === null || palavraPasse === null) return yield* new ErroImap({ passo: "LOGIN" });
  const sessao = yield* abrirSessaoImap(credencial.host, IMAP_PORTA);
  yield* sessao.comando("LOGIN", `LOGIN ${utilizador} ${palavraPasse}`);
  const caixa = lerExamine(yield* sessao.comando("EXAMINE", "EXAMINE INBOX"));
  const uidValidity = caixa.uidValidity ?? 0;
  const sair = sessao.comando("LOGOUT", "LOGOUT").pipe(Effect.ignore);
  if (desde === null || desde.uidValidity !== uidValidity) {
    const ultimoUid =
      caixa.uidNext !== null
        ? caixa.uidNext - 1
        : Math.max(0, ...lerSearch(yield* sessao.comando("UID SEARCH", "UID SEARCH ALL")));
    yield* sair;
    return { uidValidity, ultimoUid, emails: [] as ReadonlyArray<EmailLido> };
  }
  const novos = lerSearch(
    yield* sessao.comando("UID SEARCH", `UID SEARCH UID ${desde.ultimoUid + 1}:*`),
  )
    .filter((uid) => uid > desde.ultimoUid)
    .toSorted((a, b) => a - b);
  if (novos.length === 0) {
    yield* sair;
    return { uidValidity, ultimoUid: desde.ultimoUid, emails: [] as ReadonlyArray<EmailLido> };
  }
  const escolhidos = novos.slice(-EMAILS_POR_CORRIDA);
  const mensagens = lerFetch(
    yield* sessao.comando(
      "UID FETCH",
      `UID FETCH ${escolhidos.join(",")} (UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)] BODY.PEEK[TEXT]<0.1500>)`,
    ),
  );
  yield* sair;
  const emails: ReadonlyArray<EmailLido> = mensagens.map((mensagem) => {
    const campos = lerCabecalhos(mensagem.cabecalho);
    return {
      uid: mensagem.uid,
      de: campos.from ?? "",
      assunto: campos.subject ?? "",
      em: campos.date ?? "",
      trecho: textoDaPagina(mensagem.texto).slice(0, 500),
    };
  });
  return { uidValidity, ultimoUid: novos.at(-1)!, emails };
});

export const filtrarEmails = (
  emails: ReadonlyArray<EmailLido>,
  check: CheckEmail,
): ReadonlyArray<EmailLido> =>
  emails.filter(
    (email) =>
      (check.from === undefined || email.de.toLowerCase().includes(check.from.toLowerCase())) &&
      (check.subject === undefined ||
        email.assunto.toLowerCase().includes(check.subject.toLowerCase())),
  );

export const textoDosEmails = (emails: ReadonlyArray<EmailLido>): string =>
  emails
    .map((email) =>
      [`De: ${email.de}`, `Assunto: ${email.assunto}`, `Data: ${email.em}`, email.trecho].join(
        "\n",
      ),
    )
    .join("\n---\n")
    .slice(0, JOCA_MENSAGEM_MAX);

/** Keeps the last day's emails that need the owner, newest first, at most 20. */
export function juntarPrecisam(
  anteriores: ReadonlyArray<EmailQuePrecisa>,
  novos: ReadonlyArray<EmailLido>,
  agora: Date,
): ReadonlyArray<EmailQuePrecisa> {
  const desde = agora.getTime() - PRECISAM_DURAM_MS;
  return [
    ...novos.map((email) => ({ de: email.de, assunto: email.assunto, em: agora.toISOString() })),
    ...anteriores,
  ]
    .filter((email) => Date.parse(email.em) >= desde)
    .slice(0, PRECISAM_MAX);
}

export const verificarEmail = Effect.fn("verificarEmail")(function* (
  check: CheckEmail,
  estado: unknown,
  ctx: ContextoDaVerificacao,
) {
  const guardado = yield* ServerSecretStore.ServerSecretStore.use((s) =>
    s.get(JOCA_SECRET_NAMES.email),
  ).pipe(
    Effect.mapError(
      (cause) =>
        new ErroDaVerificacao({ detalhe: "não foi possível ler a credencial do email", cause }),
    ),
  );
  const credencial = Option.isNone(guardado) ? null : lerCredencial(guardado.value);
  if (credencial === null) {
    return { fire: false, bloqueio: "missing-credential" } satisfies ResultadoDaVerificacao;
  }
  const anterior = lerEstadoDoEmail(estado);
  const lido = yield* lerCaixa(credencial, anterior).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: EMAIL_TEMPO,
      orElse: () => Effect.fail(new ErroImap({ passo: "tempo" })),
    }),
    Effect.mapError((erro) => new ErroDaVerificacao({ detalhe: `email: ${erro.message}` })),
  );
  const novoEstado: EstadoDoEmail = {
    uidValidity: lido.uidValidity,
    ultimoUid: lido.ultimoUid,
    precisam: juntarPrecisam(anterior?.precisam ?? [], [], ctx.agora),
  };
  const emails = anterior === null ? [] : filtrarEmails(lido.emails, check);
  return emails.length === 0
    ? ({ fire: false, state: novoEstado } satisfies ResultadoDaVerificacao)
    : ({
        fire: true,
        state: novoEstado,
        emails,
        message: textoDosEmails(emails),
      } satisfies ResultadoDaVerificacao);
});
