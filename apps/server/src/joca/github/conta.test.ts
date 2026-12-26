import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSettings from "../../serverSettings.ts";
import { GithubAccount, GithubCredentialStore, layerAccount, layerSettingsStore } from "./conta.ts";

/** Stands in for GitHub's program: gives a code, waits for `approved`, keeps a token in its folder. */
const FAKE_GH = `
import fs from "node:fs";
import path from "node:path";
const [, , base, ...args] = process.argv;
const token = path.join(process.env.GH_CONFIG_DIR, "token");
fs.appendFileSync(path.join(base, "calls"), process.env.GH_CONFIG_DIR + "\\n");
if (args[1] === "login") {
  process.stderr.write("! First copy your one-time code: ABCD-1234\\n");
  const timer = setInterval(() => {
    if (!fs.existsSync(path.join(base, "approved"))) return;
    clearInterval(timer);
    fs.writeFileSync(token, "token-from-github");
  }, 20);
} else if (args[1] === "token") process.stdout.write(fs.readFileSync(token));
else process.stdout.write("dev\\n");
`;

const scenario = <A, E, R>(
  body: (world: {
    readonly approve: Effect.Effect<void>;
    readonly folders: Effect.Effect<ReadonlyArray<string>>;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-conta-test-" });
    const script = `${base}/gh.mjs`;
    yield* fileSystem.writeFileString(script, FAKE_GH);
    const real = yield* ChildProcessSpawner.ChildProcessSpawner;
    const layerFakeGh = Layer.succeed(
      ChildProcessSpawner.ChildProcessSpawner,
      ChildProcessSpawner.make((command) => {
        assert(command._tag === "StandardCommand" && command.command === "gh");
        return real.spawn(
          ChildProcess.make(process.execPath, [script, base, ...command.args], command.options),
        );
      }),
    );
    const layer = layerAccount.pipe(
      Layer.provideMerge(layerSettingsStore),
      Layer.provideMerge(ServerSettings.layerTest()),
      Layer.provide(Layer.mergeAll(layerFakeGh, NodeCrypto.layer)),
    );
    return yield* body({
      approve: fileSystem.writeFileString(`${base}/approved`, "").pipe(Effect.orDie),
      folders: fileSystem.readFileString(`${base}/calls`).pipe(
        Effect.map((text) => text.trim().split("\n")),
        Effect.orDie,
      ),
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.effect("signs in with a code typed on another device, and disconnects", () =>
  scenario(({ approve, folders }) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const account = yield* GithubAccount;
      const store = yield* GithubCredentialStore;
      const started = yield* account.change({ action: "start" });
      assert(started.state === "waiting");
      assert.strictEqual(started.userCode, "ABCD-1234");
      const wait = account.change({ action: "wait", attemptId: started.attemptId });

      const early = yield* Effect.forkChild(wait);
      yield* TestClock.adjust("25 seconds");
      assert.deepStrictEqual(yield* Fiber.join(early), started);
      assert.isNull(yield* store.read);

      yield* approve;
      assert.deepStrictEqual(yield* wait, { state: "connected", account: "dev" });
      assert.strictEqual(yield* store.read, "token-from-github");
      for (const folder of new Set(yield* folders)) {
        assert.include(folder, "joca-github-");
        assert.isFalse(yield* fileSystem.exists(folder));
      }

      yield* account.change({ action: "disconnect" });
      assert.isNull(yield* store.read);
    }),
  ),
);

it.effect("a cancelled or expired code signs nobody in", () =>
  scenario(({ approve }) =>
    Effect.gen(function* () {
      const account = yield* GithubAccount;
      const store = yield* GithubCredentialStore;
      const first = yield* account.change({ action: "start" });
      assert(first.state === "waiting");
      yield* account.change({ action: "cancel", attemptId: first.attemptId });

      const second = yield* account.change({ action: "start" });
      assert(second.state === "waiting");
      yield* TestClock.adjust("15 minutes");
      const expired = yield* Effect.flip(
        account.change({ action: "wait", attemptId: second.attemptId }),
      );
      assert.include(expired.message, "expired");
      yield* approve;
      assert.isNull(yield* store.read);
    }),
  ),
);
