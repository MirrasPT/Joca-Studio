import {
  JocaGithubError,
  type JocaGithubAccountInput,
  type JocaGithubAccountResult,
} from "@t3tools/contracts";
import {
  HostCredentialSettings,
  readSourceControlHostSettings,
} from "@t3tools/source-control-core/shared/definition";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerSettings from "../../serverSettings.ts";

const HOST = "github.com";
const DEVICE_CODE = /one-time code[^A-Z0-9]*([A-Z0-9]{4}-[A-Z0-9]{4})/i;

const isGithubError = Schema.is(JocaGithubError);

const refuse = (detail: string) => new JocaGithubError({ detail });

/** Where the sign-in is kept. The vault replaces this layer; nothing else knows the place. */
export class GithubCredentialStore extends Context.Service<
  GithubCredentialStore,
  {
    /** The token, or null when this server is not signed in through the app. */
    readonly read: Effect.Effect<string | null, JocaGithubError>;
    /** The person disconnected GitHub here; having no sign-in yet is not that. */
    readonly disconnected: Effect.Effect<boolean, JocaGithubError>;
    readonly save: (token: string) => Effect.Effect<void, JocaGithubError>;
    /** Also stops using a sign-in the computer itself has, so disconnected means disconnected. */
    readonly remove: Effect.Effect<void, JocaGithubError>;
  }
>()("t3/joca/github/conta/GithubCredentialStore") {}

/**
 * The settings' own token for github.com: the server already keeps it with its secrets, hides it
 * from clients and uses it for pull requests, ahead of `gh` and the environment.
 */
export const layerSettingsStore = Layer.effect(
  GithubCredentialStore,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const failed = () => refuse("The GitHub sign-in could not be read or saved on this computer.");
    const current = settings.getSettings.pipe(
      Effect.map(({ sourceControlHosts }) =>
        readSourceControlHostSettings(HostCredentialSettings, sourceControlHosts.github),
      ),
    );
    const write = (token: string, enabled: boolean) =>
      current.pipe(
        Effect.flatMap(({ hosts }) =>
          settings.updateSettings({
            sourceControlHosts: {
              github: {
                tokens: { [HOST]: token },
                hosts: { ...hosts, [HOST]: { ...hosts[HOST], enabled } },
              },
            },
          }),
        ),
        Effect.mapError(failed),
        Effect.asVoid,
      );
    return GithubCredentialStore.of({
      read: current.pipe(
        Effect.map(({ hosts, tokens }) => {
          const token = tokens[HOST];
          return hosts[HOST]?.enabled !== false && typeof token === "string" && token !== ""
            ? token
            : null;
        }),
        Effect.mapError(failed),
      ),
      disconnected: current.pipe(
        Effect.map(({ hosts }) => hosts[HOST]?.enabled === false),
        Effect.mapError(failed),
      ),
      save: Effect.fn("GithubCredentialStore.save")((token) => write(token, true)),
      remove: write("", false),
    });
  }),
);

export class GithubAccount extends Context.Service<
  GithubAccount,
  {
    readonly change: (
      input: JocaGithubAccountInput,
    ) => Effect.Effect<JocaGithubAccountResult, JocaGithubError>;
  }
>()("t3/joca/github/conta/GithubAccount") {}

interface Attempt {
  readonly id: string;
  readonly code: Deferred.Deferred<string, JocaGithubError>;
  readonly account: Deferred.Deferred<string, JocaGithubError>;
  readonly fiber: Fiber.Fiber<void>;
}

/**
 * Signs in with a code typed on any device, so a computer with no screen works too. `gh` runs in
 * a folder of its own: the computer's own `gh` sign-in is neither read nor changed, and the
 * token never reaches a client.
 */
export const layerAccount = Layer.effect(
  GithubAccount,
  Effect.gen(function* () {
    const store = yield* GithubCredentialStore;
    const fileSystem = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const random = yield* SecureRandom.SecureRandom;
    const scope = yield* Effect.scope;
    const lock = yield* Semaphore.make(1);
    const active = yield* Ref.make<Attempt | null>(null);

    const stop = Ref.getAndSet(active, null).pipe(
      Effect.flatMap((attempt) =>
        attempt === null ? Effect.void : Fiber.interrupt(attempt.fiber),
      ),
    );

    const signIn = Effect.fn("GithubAccount.signIn")(function* (
      code: Deferred.Deferred<string, JocaGithubError>,
    ) {
      const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-github-" });
      const gh = (args: ReadonlyArray<string>) =>
        spawner.spawn(
          ChildProcess.make("gh", args, {
            cwd: folder,
            env: {
              GH_CONFIG_DIR: folder,
              GH_HOST: HOST,
              GH_TOKEN: "",
              GITHUB_TOKEN: "",
              GH_PROMPT_DISABLED: "1",
              // The person opens the page where they want; the server opens nothing.
              GH_BROWSER: "none",
              GH_DEBUG: "",
              NO_COLOR: "1",
            },
            extendEnv: true,
            stdin: "ignore",
            windowsHide: true,
          }),
        );
      const read = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
        const process = yield* gh(args);
        const text = (yield* process.stdout.pipe(Stream.decodeText(), Stream.mkString)).trim();
        return (yield* process.exitCode) === 0 && text !== ""
          ? text
          : yield* refuse("GitHub did not confirm the account. Start again.");
      });
      const login = yield* gh([
        "auth",
        "login",
        "--web",
        "--hostname",
        HOST,
        "--git-protocol",
        "https",
        "--insecure-storage",
      ]);
      let output = "";
      yield* login.all.pipe(
        Stream.decodeText(),
        Stream.runForEach((chunk) => {
          output = (output + chunk).slice(-4096);
          const found = DEVICE_CODE.exec(output)?.[1];
          return found === undefined ? Effect.void : Deferred.succeed(code, found);
        }),
        Effect.forkScoped,
      );
      if ((yield* login.exitCode) !== 0) {
        return yield* refuse("The GitHub sign-in did not finish. Start again.");
      }
      const token = yield* read(["auth", "token", "--hostname", HOST]);
      const account = yield* read(["api", "user", "--jq", ".login"]);
      yield* store.save(token);
      return account;
    }, Effect.scoped);

    const start = Effect.gen(function* () {
      yield* stop;
      const id = yield* random.uuidV4().pipe(Effect.orDie);
      const code = yield* Deferred.make<string, JocaGithubError>();
      const account = yield* Deferred.make<string, JocaGithubError>();
      const fiber = yield* signIn(code).pipe(
        Effect.timeout("15 minutes"),
        Effect.mapError((error) =>
          isGithubError(error)
            ? error
            : error._tag === "TimeoutError"
              ? refuse("The code expired. Start again.")
              : refuse(
                  "This computer needs GitHub's own program (GitHub CLI) to sign in. Install it from cli.github.com and try again.",
                ),
        ),
        Effect.onExit((exit) =>
          Effect.all([
            Deferred.done(account, exit),
            Deferred.fail(code, refuse("GitHub did not give a code. Try again.")),
          ]),
        ),
        Effect.ignore,
        Effect.forkIn(scope),
      );
      yield* Ref.set(active, { id, code, account, fiber });
      const userCode = yield* Effect.raceFirst(
        Deferred.await(code),
        // Says why when it stops before there is a code.
        Deferred.await(account),
      ).pipe(
        Effect.timeoutOrElse({
          duration: "20 seconds",
          orElse: () => stop.pipe(Effect.andThen(refuse("GitHub did not give a code. Try again."))),
        }),
      );
      return { state: "waiting", attemptId: id, userCode } as const;
    });

    return GithubAccount.of({
      change: Effect.fn("GithubAccount.change")(function* (input) {
        switch (input.action) {
          case "start":
            return yield* lock.withPermits(1)(start);
          case "wait": {
            const attempt = yield* Ref.get(active);
            if (attempt === null || attempt.id !== input.attemptId) {
              return yield* refuse("Start the sign-in again.");
            }
            // Short, so a client that went away does not hold the request open.
            return yield* Deferred.await(attempt.account).pipe(
              Effect.map((account) => ({ state: "connected", account }) as const),
              Effect.timeoutOrElse({
                duration: "25 seconds",
                orElse: () =>
                  Deferred.await(attempt.code).pipe(
                    Effect.map(
                      (userCode) =>
                        ({ state: "waiting", attemptId: attempt.id, userCode }) as const,
                    ),
                  ),
              }),
            );
          }
          case "cancel":
            if ((yield* Ref.get(active))?.id === input.attemptId) yield* stop;
            return { state: "disconnected" } as const;
          case "disconnect":
            yield* lock.withPermits(1)(stop.pipe(Effect.andThen(store.remove)));
            return { state: "disconnected" } as const;
        }
      }),
    });
  }),
);
