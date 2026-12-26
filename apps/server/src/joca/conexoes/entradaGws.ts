// JOCA: CONEXOES — início de sessão do gws pelo browser, em qualquer máquina (também sem ecrã, como a VPS).
// `gws auth login` escreve o link do Google e espera a resposta em http://localhost:<porta> na máquina
// dele. O dono aprova no browser e, se esse localhost não for o da máquina, cola o endereço final aqui.
import { JocaConnectionError } from "@t3tools/contracts";
import { pastedUrl } from "@t3tools/shared/oauthCallback";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import {
  ambienteDoGws,
  caminhoDaConta,
  contasDetetadas,
  executavelDoGws,
  instalarGws,
} from "./gws.ts";

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LINK_DO_GOOGLE = /https:\/\/accounts\.google\.com\/\S+/;
const CLIENTE_OAUTH = "client_secret.json";

interface Tentativa {
  readonly redirect: URL;
  readonly fibra: Fiber.Fiber<unknown, unknown>;
  readonly feito: Deferred.Deferred<boolean>;
}

// One sign-in per account; a new start replaces the old one and stops its gws.
const tentativas = new Map<string, Tentativa>();

const erro = (detail: string) => new JocaConnectionError({ reason: "io", detail });

/** The OAuth client gws needs: the account's own, or a copy of another account's on this machine. */
const garantirClienteOAuth = Effect.fn("JocaConexoes.garantirClienteOAuth")(function* (
  pasta: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const destino = join(pasta, CLIENTE_OAUTH);
  yield* fs.makeDirectory(pasta, { recursive: true });
  if (yield* fs.exists(destino)) return;
  for (const id of yield* contasDetetadas) {
    const origem = join(yield* caminhoDaConta(id), CLIENTE_OAUTH);
    if (origem !== destino && (yield* fs.exists(origem))) {
      yield* fs.copyFile(origem, destino);
      return;
    }
  }
  return yield* erro(
    `There is no Google OAuth client on this machine. Put the ${CLIENTE_OAUTH} from Google Cloud in ${pasta} and try again.`,
  );
});

/** Starts `gws auth login` for one account and returns the Google page to approve on. */
export const comecarEntradaGws = Effect.fn("JocaConexoes.comecarEntradaGws")(function* (
  accountId: string,
) {
  if (Option.isNone(yield* executavelDoGws)) {
    if (!(yield* instalarGws)) {
      return yield* erro(
        "Couldn't install gws (Google Workspace CLI) on this machine. Install Node.js and try again.",
      );
    }
  }
  const executavel = yield* executavelDoGws;
  if (Option.isNone(executavel)) {
    return yield* erro("gws (Google Workspace CLI) was installed but can't be found.");
  }
  const pasta = yield* caminhoDaConta(accountId);
  yield* garantirClienteOAuth(pasta).pipe(
    Effect.catchTags({ PlatformError: () => erro(`Couldn't prepare the folder ${pasta}.`) }),
  );

  const anterior = tentativas.get(accountId);
  tentativas.delete(accountId);
  if (anterior !== undefined) yield* Fiber.interrupt(anterior.fibra);

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const link = yield* Deferred.make<string | null>();
  const feito = yield* Deferred.make<boolean>();
  const comando = ChildProcess.make(executavel.value, ["auth", "login"], {
    cwd: pasta,
    env: yield* ambienteDoGws(pasta),
    stdin: "ignore",
    windowsHide: true,
  });
  const fibra = yield* Effect.gen(function* () {
    const processo = yield* spawner.spawn(comando);
    let lido = "";
    yield* processo.all.pipe(
      Stream.decodeText(),
      Stream.runForEach((parte) => {
        lido = (lido + parte).slice(-64 * 1024);
        const encontrado = LINK_DO_GOOGLE.exec(lido)?.[0];
        return encontrado === undefined ? Effect.void : Deferred.succeed(link, encontrado);
      }),
      Effect.ignore,
      Effect.forkScoped,
    );
    yield* Deferred.succeed(feito, (yield* processo.exitCode) === 0);
  }).pipe(
    Effect.scoped,
    Effect.timeout("10 minutes"),
    Effect.ignore,
    Effect.ensuring(Deferred.succeed(link, null)),
    Effect.ensuring(Deferred.succeed(feito, false)),
    Effect.forkDetach,
  );

  const endereco = yield* Deferred.await(link).pipe(
    Effect.timeoutOrElse({ duration: "20 seconds", orElse: () => Effect.succeed(null) }),
  );
  const redirect = endereco === null ? null : new URL(endereco).searchParams.get("redirect_uri");
  if (endereco === null || redirect === null || !URL.canParse(redirect)) {
    yield* Fiber.interrupt(fibra);
    return yield* erro("gws didn't give a Google sign-in page. Try again.");
  }
  tentativas.set(accountId, { redirect: new URL(redirect), fibra, feito });
  return endereco;
});

/** Hands gws the address the browser landed on, then waits for it to save the sign-in. */
export const acabarEntradaGws = Effect.fn("JocaConexoes.acabarEntradaGws")(function* (
  accountId: string,
  callbackUrl: string,
) {
  const tentativa = tentativas.get(accountId);
  if (tentativa === undefined) return yield* erro("Start the sign-in again.");
  // A browser on this machine may already have reached gws.
  if (!(yield* Deferred.isDone(tentativa.feito))) {
    const resposta = yield* Effect.try({
      try: () => pastedUrl(callbackUrl),
      catch: () => erro("That isn't an address. Paste the whole address from the browser."),
    });
    const codigos = resposta.searchParams.getAll("code").length;
    const erros = resposta.searchParams.getAll("error").length;
    if (
      callbackUrl.length > 16_384 ||
      resposta.origin !== tentativa.redirect.origin ||
      !LOOPBACK.has(resposta.hostname) ||
      codigos + erros !== 1
    ) {
      return yield* erro(
        "That address isn't from this sign-in. Paste the address your browser went to after you approved.",
      );
    }
    yield* HttpClient.get(resposta).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("10 seconds"),
      Effect.ignore,
    );
  }
  const ok = yield* Deferred.await(tentativa.feito).pipe(
    Effect.timeoutOrElse({ duration: "30 seconds", orElse: () => Effect.succeed(false) }),
  );
  if (tentativas.get(accountId) === tentativa) tentativas.delete(accountId);
  if (!ok) yield* Fiber.interrupt(tentativa.fibra);
  if (!ok) return yield* erro("gws didn't finish the sign-in. Start again.");
  return {};
});
