// JOCA: portas-ocupadas
import { it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { FetchHttpClient } from "effect/http";
import { expect } from "vite-plus/test";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as PortScanner from "./PortScanner.ts";

const output = (stdout: string, code: number | null = 0): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr: "",
  code: code === null ? null : ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const scannerOn = (
  platform: "darwin" | "linux" | "win32",
  run: ProcessRunner.ProcessRunner["Service"]["run"],
  environment: Record<string, string> = {},
) =>
  PortScanner.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(BackgroundPolicy.BackgroundPolicy)({
          shouldRunOpportunisticWork: Effect.succeed(false),
        }),
        FileSystem.layerNoop({}),
        Layer.succeed(ProcessRunner.ProcessRunner, { run }),
        Layer.succeed(HostProcess.Platform, platform),
        Layer.succeed(HostProcess.Environment, environment),
        FetchHttpClient.layer,
      ),
    ),
  );

const listening = PortScanner.PortDiscovery.pipe(
  Effect.flatMap((scanner) => scanner.listListeningPorts),
);

it.effect("lists listeners no T3 terminal or agent started", () =>
  listening.pipe(
    Effect.map((ports) =>
      expect(ports).toEqual([
        { port: 3000, pid: 41, processName: "node" },
        { port: 3306, pid: 77, processName: "mysqld" },
      ]),
    ),
    Effect.provide(
      scannerOn("darwin", () =>
        Effect.succeed(
          output(
            [
              "p77",
              "cmysqld",
              "n127.0.0.1:3306",
              "p41",
              "cnode",
              "n*:3000",
              "p90",
              "cremote",
              "n192.168.1.20:8080",
            ].join("\n"),
          ),
        ),
      ),
    ),
  ),
);

it.effect("lists every Windows listener from netstat", () =>
  listening.pipe(
    Effect.map((ports) =>
      expect(ports).toEqual([
        { port: 5173, pid: 1234, processName: null },
        { port: 8000, pid: 99, processName: null },
      ]),
    ),
    Effect.provide(
      scannerOn("win32", (input) =>
        Effect.succeed(
          output(
            input.args.includes("tcpv6")
              ? "  TCP    [::]:8000              [::]:0                 LISTENING       99\r\n"
              : "  TCP    127.0.0.1:5173         0.0.0.0:0              LISTENING       1234\r\n",
          ),
        ),
      ),
    ),
  ),
);

it.effect("reports unknown, not none, when the listener table cannot be read", () =>
  Effect.gen(function* () {
    const partialNetstat = yield* listening.pipe(
      Effect.provide(
        scannerOn("win32", (input) =>
          Effect.succeed(output("", input.args.includes("tcpv6") ? 1 : 0)),
        ),
      ),
    );
    const missingLsof = yield* listening.pipe(
      Effect.provide(
        scannerOn("darwin", (input) =>
          Effect.fail(
            new ProcessRunner.ProcessSpawnError({
              command: input.command,
              argumentCount: input.args.length,
              cwd: input.cwd,
              cause: PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
                description: "lsof is not installed",
              }),
            }),
          ),
        ),
      ),
    );
    const turnedOff = yield* listening.pipe(
      Effect.provide(
        scannerOn("darwin", () => Effect.succeed(output("p1\ncnode\nn*:3000\n")), {
          T3CODE_PORT_DISCOVERY: "0",
        }),
      ),
    );
    expect([partialNetstat, missingLsof, turnedOff]).toEqual([null, null, null]);
  }),
);
