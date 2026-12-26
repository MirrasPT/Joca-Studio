import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ProcessRunner from "../../processRunner.ts";
import * as CuaDriver from "./CuaDriver.ts";

it.effect.each(["darwin", "win32"] as const)(
  "on %s, an installer that is not the checked one never runs",
  (platform) =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const failed = yield* Effect.gen(function* () {
        return yield* (yield* CuaDriver.CuaDriver).install;
      }).pipe(
        Effect.flip,
        Effect.provide(
          CuaDriver.layer.pipe(
            Layer.provide(
              Layer.succeed(ProcessRunner.ProcessRunner, {
                run: ({ command }: { readonly command: string }) =>
                  Effect.sync(() => void ran.push(command)),
              } as never),
            ),
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make((request) =>
                  Effect.succeed(HttpClientResponse.fromWeb(request, new Response("echo swapped"))),
                ),
              ),
            ),
            Layer.provide(NodeServices.layer),
          ),
        ),
        Effect.provideService(HostProcess.Platform, platform),
      );
      expect(failed.message).toContain("is not the file Joca Studio was checked against");
      expect(ran).toEqual([]);
    }),
);
