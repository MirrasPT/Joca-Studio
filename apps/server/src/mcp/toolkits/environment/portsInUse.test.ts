// JOCA: portas-ocupadas
import { expect, it } from "@effect/vitest";
import { EnvironmentId, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as PortScanner from "../../../preview/PortScanner.ts";
import * as HostResources from "../../../resourceTelemetry/HostResources.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpSignIn from "../../../mcpApps/McpSignIn.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as EnvironmentHandlers from "./handlers.ts";
import { EnvironmentToolkit } from "./tools.ts";

const pc = EnvironmentId.make("environment:pc");
const mac = EnvironmentId.make("environment:mac");
const laptop = EnvironmentId.make("environment:laptop");
const old = EnvironmentId.make("environment:old");
const silent = EnvironmentId.make("environment:silent");

const link = (environmentId: EnvironmentId, label: string) => ({
  environmentId,
  label,
  status: "reachable" as const,
  access: "full-access" as const,
  expiresAt: "2026-12-31T00:00:00.000Z",
  lastError: null,
});

const linkExpired = (environmentId: EnvironmentId, label: string) => ({
  ...link(environmentId, label),
  status: "expired" as const,
});

const handlersWith = (input: {
  readonly links: ReadonlyArray<ReturnType<typeof link> | ReturnType<typeof linkExpired>>;
  readonly forwarded: Ref.Ref<ReadonlyArray<unknown>>;
}) =>
  McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        ThreadCommandExecutor.layer,
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId: pc,
          requestNamespace: "provider:ports",
          thread: undefined,
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({}),
        Layer.mock(Settings.ServerSettingsService)({}),
        Layer.mock(HostResources.HostResources)({}),
        Layer.mock(McpSignIn.McpSignIn)({}),
        Layer.mock(Environment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId: pc,
            label: "PC",
            platform: { os: "windows", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.mock(PortScanner.PortDiscovery)({
          trackAgent: () => () => undefined,
          listListeningPorts: Effect.succeed([{ port: 3000, pid: 7, processName: "node" }]),
        }),
        Layer.mock(PeerForwarding.PeerForwarding)({
          links: () => Effect.succeed({ environmentId: pc, links: input.links, notListed: "" }),
          call: (_scope, tool, environmentId, params) =>
            Ref.update(input.forwarded, (calls) => [...calls, { tool: tool.name, params }]).pipe(
              Effect.andThen(
                environmentId === mac
                  ? Effect.succeed({
                      busyPorts: [3000, 3001],
                      machines: [
                        {
                          environmentId: mac,
                          label: "Mac",
                          ports: [
                            { port: 3000, processName: "node" },
                            { port: 3001, processName: "php" },
                          ],
                          error: null,
                        },
                      ],
                      linksError: null,
                    } as never)
                  : environmentId === old
                    ? Effect.fail(
                        new OrchestratorMcpFailure({
                          code: "invalid_request",
                          message: "Unknown tool t3_ports_in_use.",
                        }),
                      )
                    : Effect.never,
              ),
            ),
        }),
      ),
    ),
  );

const callTool = (thisMachineOnly?: boolean) =>
  EnvironmentToolkit.pipe(
    Effect.flatMap((toolkit) =>
      toolkit.handle("t3_ports_in_use", thisMachineOnly === undefined ? {} : { thisMachineOnly }),
    ),
    Stream.unwrap,
    Stream.runCollect,
    Effect.map((parts) => parts.at(-1)?.result),
  );

it.effect(
  "joins this machine's ports with every linked machine's, and names the unknown ones",
  () =>
    Effect.gen(function* () {
      const forwarded = yield* Ref.make<ReadonlyArray<unknown>>([]);
      const result = yield* Effect.gen(function* () {
        const call = yield* Effect.forkChild(callTool());
        yield* TestClock.adjust("10 seconds");
        return yield* Fiber.join(call);
      }).pipe(
        Effect.provide(
          handlersWith({
            links: [
              link(mac, "Mac"),
              linkExpired(laptop, "Laptop"),
              link(old, "Old"),
              link(silent, "Silent"),
            ],
            forwarded,
          }),
        ),
      );
      expect(result).toEqual({
        busyPorts: [3000, 3001],
        machines: [
          {
            environmentId: pc,
            label: "PC",
            ports: [{ port: 3000, processName: "node" }],
            error: null,
          },
          {
            environmentId: mac,
            label: "Mac",
            ports: [
              { port: 3000, processName: "node" },
              { port: 3001, processName: "php" },
            ],
            error: null,
          },
          { environmentId: laptop, label: "Laptop", ports: null, error: "Link is expired." },
          { environmentId: old, label: "Old", ports: null, error: "Unknown tool t3_ports_in_use." },
          {
            environmentId: silent,
            label: "Silent",
            ports: null,
            error: "Did not answer within 10 seconds.",
          },
        ],
        linksError: null,
      });
      // A linked machine answers for itself only, so two machines linked both ways never loop.
      expect(yield* Ref.get(forwarded)).toEqual([
        { tool: "t3_ports_in_use", params: { thisMachineOnly: true } },
        { tool: "t3_ports_in_use", params: { thisMachineOnly: true } },
        { tool: "t3_ports_in_use", params: { thisMachineOnly: true } },
      ]);
    }),
);

it.effect("asks no linked machine when told to read only this one", () =>
  Effect.gen(function* () {
    const forwarded = yield* Ref.make<ReadonlyArray<unknown>>([]);
    const result = yield* callTool(true).pipe(
      Effect.provide(handlersWith({ links: [link(mac, "Mac")], forwarded })),
    );
    expect(result).toMatchObject({ busyPorts: [3000], linksError: null });
    expect(yield* Ref.get(forwarded)).toEqual([]);
  }),
);
