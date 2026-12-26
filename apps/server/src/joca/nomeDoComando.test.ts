import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as CliOutput from "effect/cli/CliOutput";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestConsole from "effect/testing/TestConsole";

import { runCliWith } from "../binCli.ts";
import { commandName } from "../cliVersion.ts";
import { commandFormatter } from "./nomeDoComando.ts";

const printed = (args: ReadonlyArray<string>, name: string) =>
  Effect.gen(function* () {
    yield* runCliWith(args, { version: "1.2.3" });
    return (yield* TestConsole.logLines).join("\n");
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        NetService.layer,
        FetchHttpClient.layer,
        CliOutput.layer(commandFormatter(name)),
        TestConsole.layer,
      ),
    ),
  );

it("calls the installed app's command joca-studio, and a server from source t3", () => {
  assert.strictEqual(commandName({ electron: "40.0.0" }), "joca-studio");
  assert.strictEqual(commandName({}), "t3");
});

it.effect("writes the installed app's help and version as joca-studio", () =>
  Effect.gen(function* () {
    const help = yield* printed(["triage", "--help"], "joca-studio");
    assert.include(help, "joca-studio triage");
    assert.notMatch(help, /(?<![./\w-])t3(?![\w./-])/);
    assert.include(yield* printed(["--version"], "joca-studio"), "joca-studio");
  }),
);
