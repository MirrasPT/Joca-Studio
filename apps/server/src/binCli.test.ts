import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as NetService from "@t3tools/shared/Net";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type { Command } from "effect/cli";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";

import { makeCli, runCliWith } from "./binCli.ts";
import * as BootService from "./cloud/bootService.ts";

const CliTestLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  FetchHttpClient.layer,
);

it.effect("root help stubs describe each subcommand like the subcommand itself", () =>
  Effect.gen(function* () {
    const describe = (cli: Command.Command.Any) =>
      cli.subcommands
        .flatMap((group) => group.commands)
        .map(({ name, description, shortDescription }) => ({
          name,
          description,
          shortDescription,
        }));
    const stubs = describe(yield* makeCli({ args: [] }));
    const loaded = describe(yield* makeCli());
    assert.deepStrictEqual(stubs, loaded);
  }),
);

it.effect("makeCli eagerly loads real subcommands for --wizard=true", () =>
  Effect.gen(function* () {
    const cli = yield* makeCli({ args: ["--wizard=true"] });
    const serviceSubcommand = cli.subcommands
      .flatMap((group) => group.commands)
      .find((command) => command.name === "service");
    assert.isDefined(serviceSubcommand);
    const nestedNames = serviceSubcommand.subcommands.flatMap((group) =>
      group.commands.map((command) => command.name),
    );
    assert.include(nestedNames, "status");
    assert.include(nestedNames, "install");
  }),
);

it.effect("runCliWith renders full subcommand help for `t3 --help true service`", () =>
  Effect.gen(function* () {
    yield* runCliWith(["--help", "true", "service"], { version: "0.0.0" });
    const output = (yield* TestConsole.logLines).map(String).join("\n");

    assert.include(output, "t3 service");
    assert.include(output, "install");
    assert.include(output, "status");
  }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

it.effect.each([["--help"], ["--help", "service"]])(
  "%s offers neither `update` nor `install`, which always refuse",
  (args) =>
    Effect.gen(function* () {
      yield* runCliWith(args, { version: "0.0.0" });
      const output = (yield* TestConsole.logLines).map(String).join("\n");

      assert.match(output, /uninstall/);
      assert.notMatch(output, /^\s+(update|install)\b/m);
    }).pipe(Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);

// Sem simular a recusa (`up.test.ts` simula-a): o que o `t3 up` faz mesmo nesta versão.
it.effect.each<{
  readonly label: string;
  readonly installed: boolean;
  readonly current: boolean;
  readonly refused: boolean;
  readonly problems?: ReadonlyArray<"service-stopped" | "restart-pending">;
}>([
  { label: "no service yet", installed: false, current: false, refused: true },
  { label: "an outdated service", installed: true, current: false, refused: true },
  { label: "a current service", installed: true, current: true, refused: false },
  {
    label: "a stopped service",
    installed: true,
    current: false,
    refused: true,
    problems: ["service-stopped"],
  },
  {
    label: "a restart pending",
    installed: true,
    current: false,
    refused: true,
    problems: ["restart-pending"],
  },
])("t3 up refuses before writing anything when it cannot handle the service: $label", (input) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-up-refusal-" });
    yield* fs.writeFileString(`${baseDir}/service.env`, "T3CODE_LAN=false\n");
    let restarts = 0;
    const bootService = BootService.BootService.of({
      status: Effect.succeed({
        supported: true,
        installed: input.installed,
        current: input.current,
        ...(input.problems === undefined ? {} : { problems: input.problems }),
        unitPath: `${baseDir}/t3code.service`,
        logPath: `${baseDir}/boot-service.log`,
      }),
      withStopped: (operation) => operation,
      restart: Effect.sync(() => {
        restarts++;
        return "restarted" as const;
      }),
      install: () => Effect.die("install must not run"),
      uninstall: Effect.succeed(false),
    });

    const exit = yield* runCliWith(["up", "--base-dir", baseDir, "--lan", "--yes"], {
      version: "0.0.0",
    }).pipe(Effect.provideService(BootService.BootService, bootService), Effect.exit);

    assert.strictEqual(exit._tag, input.refused ? "Failure" : "Success");
    // A restart is all a stopped or waiting service needs, and it is not refused.
    const said = exit._tag === "Failure" ? Cause.pretty(exit.cause) : "";
    assert.strictEqual(said.includes("service restart"), input.problems !== undefined);
    assert.strictEqual(restarts, input.refused ? 0 : 1);
    assert.strictEqual(
      yield* fs.readFileString(`${baseDir}/service.env`),
      `T3CODE_LAN=${!input.refused}\n`,
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(CliTestLayer, Layer.fresh(TestConsole.layer)))),
);
