// Joca Studio — U3: o «Import from» traz também marcadores, o histórico de 90 dias e as
// palavras-passe (para o cofre), ao lado dos cookies do T3 (que continuam no IPC dele). Cada tipo
// corre à parte e com prazo; uma falha fica no log e volta ao assistente com a mensagem, sem
// impedir os outros tipos (Lei 1).
import { BrowserImportSourceId, TrimmedNonEmptyString } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import { importarCredenciais } from "../../joca/cofre/cofre.ts";
import { saveImportedHistory } from "../../joca/historico/historico.ts";
import { importChromiumHistory } from "../../joca/historico/importChromiumHistory.ts";
import type { Marcador } from "../../joca/marcadores/arvore.ts";
import {
  importChromiumBookmarks,
  importFirefoxBookmarks,
  type ResultadoImportacao,
} from "../../joca/marcadores/importar.ts";
import { saveImportedBookmarks } from "../../joca/marcadores/marcadores.ts";
import * as BrowserImport from "./BrowserImport.ts";
import { importarLoginsChromium } from "./ChromiumLogins.ts";
import { JOCA_IMPORT_BROWSER_EXTRAS_CHANNEL } from "./jocaImportChannel.ts";

// minimo: um prazo fixo por tipo; um perfil com histórico enorme num disco lento pode precisar de mais.
const PRAZO = Duration.seconds(60);

class ImportacaoForaDoPrazoError extends Schema.TaggedError<ImportacaoForaDoPrazoError>()(
  "ImportacaoForaDoPrazoError",
  { tipo: Schema.String },
) {
  override get message(): string {
    return `Importing ${this.tipo} took longer than ${Duration.toSeconds(PRAZO)} seconds.`;
  }
}

// Só contagens atravessam o IPC; nunca valores (as palavras-passe ficam no processo principal).
const ContagemExtra = Schema.Union([
  Schema.TaggedStruct("imported", {
    imported: Schema.Int,
    skipped: Schema.Int,
    updated: Schema.optionalKey(Schema.Int),
    failed: Schema.optionalKey(Schema.Int),
    skippedBy: Schema.optionalKey(
      Schema.Struct({
        neverSaved: Schema.Int,
        noPassword: Schema.Int,
        notWebsite: Schema.Int,
        duplicate: Schema.Int,
        alreadySaved: Schema.Int,
      }),
    ),
  }),
  Schema.TaggedStruct("failed", { error: Schema.String }),
  Schema.TaggedStruct("unsupported", {}),
]);
type ContagemExtra = typeof ContagemExtra.Type;

type TipoExtra = "bookmarks" | "history" | "passwords";

export const contarLinks = (nodes: ReadonlyArray<Marcador>): number =>
  nodes.reduce((total, node) => total + (node.type === "url" ? 1 : contarLinks(node.children)), 0);

const mensagemDaFalha = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause);
  return error instanceof Error && error.message.length > 0 ? error.message : String(error);
};

type Contagem = Omit<Extract<ContagemExtra, { _tag: "imported" }>, "_tag">;

const correr = <E, R>(tipo: TipoExtra, passo: Effect.Effect<Contagem, E, R> | undefined) =>
  passo === undefined
    ? Effect.succeed<ContagemExtra>({ _tag: "unsupported" })
    : passo.pipe(
        Effect.timeoutOrElse({
          duration: PRAZO,
          orElse: () => Effect.fail(new ImportacaoForaDoPrazoError({ tipo })),
        }),
        Effect.map((contagem): ContagemExtra => ({ _tag: "imported", ...contagem })),
        Effect.catchCause((cause) =>
          Effect.logWarning("Joca U3: importação falhou.", { tipo, cause }).pipe(
            Effect.as<ContagemExtra>({ _tag: "failed", error: mensagemDaFalha(cause) }),
          ),
        ),
      );

/** Corre só os tipos escolhidos; um tipo sem passo para o motor da origem fica «unsupported». */
export const importarExtras = Effect.fn("BrowserImport.importarExtras")(function* <
  EB,
  RB,
  EH,
  RH,
  EP,
  RP,
>(
  escolha: {
    readonly bookmarks: boolean;
    readonly history: boolean;
    readonly passwords: boolean;
  },
  passos: {
    readonly bookmarks: Effect.Effect<Contagem, EB, RB> | undefined;
    readonly history: Effect.Effect<Contagem, EH, RH> | undefined;
    readonly passwords: Effect.Effect<Contagem, EP, RP> | undefined;
  },
) {
  return {
    ...(escolha.bookmarks ? { bookmarks: yield* correr("bookmarks", passos.bookmarks) } : {}),
    ...(escolha.history ? { history: yield* correr("history", passos.history) } : {}),
    ...(escolha.passwords ? { passwords: yield* correr("passwords", passos.passwords) } : {}),
  };
});

export const importBrowserExtras = makeIpcMethod({
  channel: JOCA_IMPORT_BROWSER_EXTRAS_CHANNEL,
  payload: Schema.Struct({
    sourceId: BrowserImportSourceId,
    sourceProfileDirectory: TrimmedNonEmptyString,
    bookmarks: Schema.Boolean,
    history: Schema.Boolean,
    passwords: Schema.Boolean,
  }),
  result: Schema.Struct({
    bookmarks: Schema.optionalKey(ContagemExtra),
    history: Schema.optionalKey(ContagemExtra),
    passwords: Schema.optionalKey(ContagemExtra),
  }),
  handler: Effect.fn("joca.browserImport.importExtras")(function* (input) {
    const browserImport = yield* BrowserImport.BrowserImport;
    // Mesma regra dos cookies: origem e perfil listados, browser fechado.
    const origem = yield* browserImport.resolveSourceProfile(input);
    const gravarMarcadores = (lidos: ResultadoImportacao) =>
      saveImportedBookmarks(lidos, origem.name).pipe(
        Effect.as({
          imported: contarLinks(lidos.bar) + contarLinks(lidos.other),
          skipped: lidos.skipped,
        }),
      );
    // A Keychain fica fora do prazo de 60 s (o pedido modal espera pelo dono, como nos cookies);
    // uma recusa vira a linha «Failed» das palavras-passe. Só se pede se forem escolhidas.
    const chaves =
      input.passwords && origem.chaves ? yield* Effect.result(origem.chaves) : undefined;
    // Mudar o que cada motor suporta pede o mesmo em `tiposSuportados` (web, joca/importar).
    return yield* importarExtras(input, {
      bookmarks:
        origem.engine === "chromium"
          ? importChromiumBookmarks(origem.profilePath).pipe(Effect.flatMap(gravarMarcadores))
          : origem.engine === "firefox"
            ? importFirefoxBookmarks(origem.profilePath).pipe(
                Effect.flatMap(gravarMarcadores),
                Effect.scoped,
              )
            : undefined,
      history:
        origem.engine === "chromium"
          ? importChromiumHistory(origem.profilePath).pipe(
              Effect.flatMap(saveImportedHistory),
              Effect.map((imported) => ({ imported, skipped: 0 })),
            )
          : undefined,
      passwords:
        chaves === undefined
          ? undefined
          : Effect.fromResult(chaves).pipe(
              Effect.flatMap((keys) =>
                importarLoginsChromium(
                  { profilePath: origem.profilePath, keys, platform: origem.platform },
                  importarCredenciais,
                ),
              ),
            ),
    });
  }),
});
