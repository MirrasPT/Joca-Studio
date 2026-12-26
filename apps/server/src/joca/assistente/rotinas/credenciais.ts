// JOCA: ROT — credenciais das rotinas no ServerSecretStore (texto simples, 0600, em
// <stateDir>/secrets/). Valida a forma antes de guardar; nenhum erro nem log cita o valor.
import { JocaRoutineError, type JocaCredentialName } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import { JOCA_SECRET_NAMES } from "./tipos.ts";

const NOMES = Object.keys(JOCA_SECRET_NAMES) as ReadonlyArray<JocaCredentialName>;

const invalida = (nome: JocaCredentialName, detail: string) =>
  Result.fail(new JocaRoutineError({ reason: "invalid", detail: `${nome}: ${detail}` }));

/** The text to store, or why the value has the wrong shape. Never quotes the value. */
export const validarCredencial = (
  nome: JocaCredentialName,
  valor: string,
  extra?: { readonly user?: string | undefined },
): Result.Result<string, JocaRoutineError> => {
  const limpo = valor.trim();
  if (limpo.length === 0) return invalida(nome, "the value is empty.");
  switch (nome) {
    case "jev":
    case "openai":
    case "gemini":
      return /\s/.test(limpo) || limpo.length > 512
        ? invalida(nome, "expected one API key without spaces.")
        : Result.succeed(limpo);
    case "email": {
      const user = extra?.user?.trim() ?? "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user)) {
        return invalida(nome, "expected the email address in `user`.");
      }
      const appPassword = limpo.replace(/\s+/g, "");
      if (appPassword.length < 8 || appPassword.length > 64) {
        return invalida(nome, "expected the 16-character app password.");
      }
      return Result.succeed(JSON.stringify({ user, appPassword, host: "imap.gmail.com" }));
    }
    case "calendar": {
      let url: URL;
      try {
        url = new URL(limpo);
      } catch {
        return invalida(nome, "expected the calendar's secret iCal address.");
      }
      return url.protocol === "https:"
        ? Result.succeed(url.toString())
        : invalida(nome, "the iCal address must start with https://.");
    }
    case "firebase": {
      let conta: unknown;
      try {
        conta = JSON.parse(limpo);
      } catch {
        return invalida(nome, "expected the service account JSON file's contents.");
      }
      const campos = ["project_id", "client_email", "private_key"] as const;
      const valido =
        typeof conta === "object" &&
        conta !== null &&
        campos.every(
          (campo) =>
            typeof (conta as Record<string, unknown>)[campo] === "string" &&
            ((conta as Record<string, string>)[campo] ?? "").length > 0,
        );
      return valido
        ? Result.succeed(limpo)
        : invalida(
            nome,
            "the service account JSON needs project_id, client_email and private_key.",
          );
    }
  }
};

const falhaDoCofre = (nome: JocaCredentialName) =>
  new JocaRoutineError({ reason: "io", detail: `Could not reach the stored ${nome} credential.` });

export const guardarCredencial = Effect.fn("JocaRotinas.guardarCredencial")(function* (
  nome: JocaCredentialName,
  valor: string,
  extra?: { readonly user?: string | undefined },
) {
  const guardar = validarCredencial(nome, valor, extra);
  if (Result.isFailure(guardar)) return yield* guardar.failure;
  const cofre = yield* ServerSecretStore.ServerSecretStore;
  yield* cofre
    .set(JOCA_SECRET_NAMES[nome], new TextEncoder().encode(guardar.success))
    .pipe(Effect.mapError(() => falhaDoCofre(nome)));
});

export const apagarCredencial = Effect.fn("JocaRotinas.apagarCredencial")(function* (
  nome: JocaCredentialName,
) {
  const cofre = yield* ServerSecretStore.ServerSecretStore;
  yield* cofre.remove(JOCA_SECRET_NAMES[nome]).pipe(Effect.mapError(() => falhaDoCofre(nome)));
});

/** The stored text; a read failure is logged by name only and counts as missing. */
export const lerCredencial = Effect.fn("JocaRotinas.lerCredencial")(
  function* (nome: JocaCredentialName) {
    const cofre = yield* ServerSecretStore.ServerSecretStore;
    const bytes = yield* cofre.get(JOCA_SECRET_NAMES[nome]);
    return Option.map(bytes, (valor) => new TextDecoder().decode(valor));
  },
  (effect, nome) =>
    effect.pipe(
      Effect.catch(() =>
        Effect.logWarning("JOCA could not read a stored credential", { credential: nome }).pipe(
          Effect.as(Option.none<string>()),
        ),
      ),
    ),
);

export const presencas = Effect.gen(function* () {
  const presentes = {} as Record<JocaCredentialName, boolean>;
  for (const nome of NOMES) presentes[nome] = Option.isSome(yield* lerCredencial(nome));
  return presentes as Readonly<Record<JocaCredentialName, boolean>>;
});
