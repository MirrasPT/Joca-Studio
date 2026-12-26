// JOCA: CONEXOES — início de sessão do GitHub CLI por link + código, em qualquer máquina (também a VPS).
// `gh auth login --web` sem terminal escreve um código e https://github.com/login/device, e fica à
// espera até o dono aprovar esse código num browser de qualquer computador.
import { JocaConnectionError } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const CODIGO = /one-time code[^A-Z0-9]*([A-Z0-9]{4}-[A-Z0-9]{4})/i;
const PAGINA = /https:\/\/github\.com\/login\/device\S*/;

interface Tentativa {
  readonly fibra: Fiber.Fiber<unknown, unknown>;
  readonly feito: Deferred.Deferred<boolean>;
}

// One GitHub sign-in at a time; a new start stops the old gh.
let tentativa: Tentativa | undefined;

const erro = (detail: string) => new JocaConnectionError({ reason: "io", detail });

/** Starts `gh auth login --web` and returns the page and the code to type there. */
export const comecarEntradaGh = Effect.fn("JocaConexoes.comecarEntradaGh")(function* () {
  const anterior = tentativa;
  tentativa = undefined;
  if (anterior !== undefined) yield* Fiber.interrupt(anterior.fibra);

  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const pedido = yield* Deferred.make<{ url: string; userCode: string } | null>();
  const feito = yield* Deferred.make<boolean>();
  const comando = ChildProcess.make(
    "gh",
    ["auth", "login", "--web", "--hostname", "github.com", "--git-protocol", "https"],
    { env: { GH_PROMPT_DISABLED: "1" }, extendEnv: true, stdin: "ignore", windowsHide: true },
  );
  const fibra = yield* Effect.gen(function* () {
    const processo = yield* spawner.spawn(comando);
    let lido = "";
    yield* processo.all.pipe(
      Stream.decodeText(),
      Stream.runForEach((parte) => {
        lido = (lido + parte).slice(-16 * 1024);
        const codigo = CODIGO.exec(lido)?.[1];
        const url = PAGINA.exec(lido)?.[0];
        return codigo === undefined || url === undefined
          ? Effect.void
          : Deferred.succeed(pedido, { url, userCode: codigo });
      }),
      Effect.ignore,
      Effect.forkScoped,
    );
    yield* Deferred.succeed(feito, (yield* processo.exitCode) === 0);
  }).pipe(
    Effect.scoped,
    Effect.timeout("15 minutes"),
    Effect.ignore,
    Effect.ensuring(Deferred.succeed(pedido, null)),
    Effect.ensuring(Deferred.succeed(feito, false)),
    Effect.forkDetach,
  );

  const resultado = yield* Deferred.await(pedido).pipe(
    Effect.timeoutOrElse({ duration: "20 seconds", orElse: () => Effect.succeed(null) }),
  );
  if (resultado === null) {
    yield* Fiber.interrupt(fibra);
    return yield* erro("gh didn't give a GitHub sign-in code. Try again.");
  }
  tentativa = { fibra, feito };
  return resultado;
});

/** Waits for gh to see the approval and save the sign-in. */
export const acabarEntradaGh = Effect.fn("JocaConexoes.acabarEntradaGh")(function* () {
  const atual = tentativa;
  if (atual === undefined) return yield* erro("Start the sign-in again.");
  const ok = yield* Deferred.await(atual.feito).pipe(
    Effect.timeoutOrElse({ duration: "30 seconds", orElse: () => Effect.succeed(false) }),
  );
  if (!ok) {
    return yield* erro(
      "GitHub hasn't confirmed yet. Type the code on the GitHub page, approve, then press Finish again.",
    );
  }
  if (tentativa === atual) tentativa = undefined;
  return {};
});
