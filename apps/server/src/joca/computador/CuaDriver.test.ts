import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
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

/** A daemon as v0.73.0 answers (measured 2026-12-28): what is read belongs to the named session. */
const daemon = () => {
  const reads = new Set<string>();
  const ended = new Set<string>();
  const spawned: Array<string> = [];
  const answer = (code: number, value: unknown) => ({
    code,
    stdout: JSON.stringify(value),
    stderr: "",
    timedOut: false,
  });
  const run = (args: ReadonlyArray<string>) => {
    const [, tool = "", json = "{}"] = args;
    const { session } = JSON.parse(json) as { readonly session?: string };
    spawned.push(tool);
    if (tool === "start_session") {
      ended.delete(session!);
      return answer(0, { active: true });
    }
    if (session !== undefined && ended.has(session)) {
      return answer(1, { refusal: { code: "session_ended" }, status: "refused" });
    }
    if (tool === "get_window_state") {
      if (session !== undefined) reads.add(session);
      return answer(0, { snapshot_id: "s00000001" });
    }
    return session !== undefined && reads.has(session)
      ? answer(0, { ok: true })
      : answer(1, { current_snapshots: [], refusal: { code: "stale_element_token" } });
  };
  return { run, ended, spawned };
};

it.effect("a click finds what its own chat just read, also after the session ended", () => {
  const { run, ended, spawned } = daemon();
  return Effect.gen(function* () {
    const driver = yield* CuaDriver.CuaDriver;
    const click = (session: string) =>
      driver.call("click", { element_token: "s00000001:1" }, Effect.void, session);
    yield* driver.call("get_window_state", { pid: 7, window_id: 9 }, Effect.void, "chat-1");
    expect(yield* click("chat-1")).toEqual({ ok: true });
    expect((yield* click("chat-2").pipe(Effect.flip)).message).toContain("stale_element_token");
    ended.add("chat-1");
    spawned.length = 0;
    expect(yield* click("chat-1")).toEqual({ ok: true });
    expect(spawned).toEqual(["click", "start_session", "click"]);
    // A Stop pressed meanwhile: the name is not brought back and nothing is asked again.
    ended.add("chat-1");
    spawned.length = 0;
    let checks = 0;
    const stop = Effect.suspend(() =>
      ++checks > 1
        ? Effect.fail(new OrchestratorMcpFailure({ code: "capability_denied", message: "Stop" }))
        : Effect.void,
    );
    const error = yield* driver.call("click", {}, stop, "chat-1").pipe(Effect.flip);
    expect(error.message).toBe("Stop");
    expect(spawned).toEqual(["click"]);
  }).pipe(
    Effect.provide(
      CuaDriver.layer.pipe(
        Layer.provide(
          Layer.succeed(ProcessRunner.ProcessRunner, {
            run: ({ args }: { readonly args: ReadonlyArray<string> }) =>
              Effect.sync(() => run(args)),
          } as never),
        ),
        Layer.provide(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("no download here")),
          ),
        ),
        Layer.provide(NodeServices.layer),
      ),
    ),
    // Any file that exists stands for the installed driver.
    Effect.provideService(HostProcess.Environment, { JOCA_CUA_DRIVER_PATH: process.execPath }),
  );
});
