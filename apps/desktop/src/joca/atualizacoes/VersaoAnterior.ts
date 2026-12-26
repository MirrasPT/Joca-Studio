// Joca Studio — «Voltar à versão anterior» no processo principal: diz o que se pode fazer e fá-lo pelo
// atualizador que existe. Os dados copiam-se antes (no Mac em `preparar`, no Windows ao instalar).
import type { JocaGoBackResult, JocaPreviousVersion } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as DesktopUpdates from "../../updates/DesktopUpdates.ts";
import { procurarAnterior } from "./anterior.ts";

export class ErroAoVoltar extends Schema.TaggedError<ErroAoVoltar>()("ErroAoVoltar", {
  razao: Schema.Literals(["backup", "download"]),
  detalhe: Schema.String,
}) {}

export const erroAoVoltar = (razao: "backup" | "download") => (causa: unknown) =>
  new ErroAoVoltar({ razao, detalhe: causa instanceof Error ? causa.message : String(causa) });

/** O que cada atualizador sabe fazer para instalar uma versão mais velha. */
export interface AppAnterior {
  readonly origem: (versao: string) => Effect.Effect<"saved" | "published" | null, ErroAoVoltar>;
  /** Deixa-a pronta a instalar; o atualizador passa a anunciá-la como descarregada. */
  readonly preparar: (versao: string) => Effect.Effect<void, ErroAoVoltar>;
  /** Não se instalou: as verificações voltam ao normal. */
  readonly desistir: Effect.Effect<void>;
}

/** `app: null` onde o atualizador não sabe voltar atrás. */
export class JocaAppAnterior extends Context.Service<
  JocaAppAnterior,
  { readonly app: AppAnterior | null }
>()("@t3tools/desktop/joca/atualizacoes/VersaoAnterior/JocaAppAnterior") {}

export class JocaVoltar extends Context.Service<
  JocaVoltar,
  {
    readonly ver: Effect.Effect<JocaPreviousVersion, ErroAoVoltar>;
    readonly voltar: (versao: string) => Effect.Effect<JocaGoBackResult>;
  }
>()("@t3tools/desktop/joca/atualizacoes/VersaoAnterior/JocaVoltar") {}

export const semVoltar = JocaVoltar.of({
  ver: Effect.succeed({ state: "unsupported" } as const),
  voltar: Effect.fn("JocaVoltar.semVoltar")((_versao: string) =>
    Effect.succeed({ failure: "changed", detail: "" } as const),
  ),
});

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const updates = yield* DesktopUpdates.DesktopUpdates;
  const { app } = yield* JocaAppAnterior;
  const path = yield* Path.Path;

  const ver: Effect.Effect<JocaPreviousVersion, ErroAoVoltar> = Effect.gen(function* () {
    if (app === null || Option.isSome(yield* updates.disabledReason)) {
      return { state: "unsupported" } as const;
    }
    const anterior = yield* Effect.tryPromise({
      try: () =>
        procurarAnterior({
          copias: path.join(environment.homeDirectory, ".joca-studio-copias"),
          dados: environment.stateDir,
          versaoInstalada: environment.appVersion,
        }),
      catch: erroAoVoltar("backup"),
    });
    if (anterior.estado === "nenhuma") return { state: "none" } as const;
    const version = anterior.versao;
    if (anterior.estado === "nao-serve") {
      return { state: "incompatible", version, migrations: anterior.migracoes } as const;
    }
    const source = yield* app.origem(version);
    return source === null
      ? ({ state: "missing-app", version } as const)
      : ({ state: "ready", version, source } as const);
  });

  const instalar = Effect.fn("JocaVoltar.instalar")(function* (app: AppAnterior, versao: string) {
    const antes = yield* updates.getState;
    const desistir = app.desistir.pipe(Effect.andThen(updates.discardPrepared(versao, antes)));
    return yield* Effect.gen(function* () {
      yield* app.preparar(versao);
      // O atualizador aplica os seus próprios eventos: instala-se quando ele a der por descarregada.
      yield* Effect.scoped(
        Effect.flatMap(updates.subscribe, ({ latest, changes }) =>
          Stream.concat(Stream.make(latest), changes).pipe(
            Stream.filter((estado) => estado.downloadedVersion === versao),
            Stream.runHead,
          ),
        ),
      ).pipe(Effect.timeoutOption("10 seconds"));
      const resultado = yield* updates.installPrepared(versao);
      if (resultado.accepted && !resultado.failed) return { failure: null, detail: "" } as const;
      yield* desistir;
      return { failure: "install", detail: resultado.state.message ?? "" } as const;
    }).pipe(
      Effect.catchTags({
        ErroAoVoltar: (erro) => Effect.as(desistir, { failure: erro.razao, detail: erro.detalhe }),
      }),
    );
  });

  return JocaVoltar.of({
    ver,
    voltar: Effect.fn("JocaVoltar.voltar")(function* (versao: string) {
      // Volta-se a ver antes de mexer: os dados podem já não servir.
      const agora = yield* Effect.option(ver);
      if (
        app === null ||
        Option.isNone(agora) ||
        agora.value.state !== "ready" ||
        agora.value.version !== versao
      ) {
        return { failure: "changed", detail: "" } as const;
      }
      return yield* instalar(app, versao);
    }),
  });
});

export const layer = Layer.effect(JocaVoltar, make);
