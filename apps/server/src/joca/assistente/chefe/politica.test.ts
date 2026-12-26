// JOCA: JOCA-CHEFE — JOCA runs with full access (no hard Codex sandbox clamp; guidance is recommendation-only).
import { assert, describe, it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { RuntimePolicyV2 } from "../../../orchestration-v2/RuntimePolicy.ts";
import { layerPoliticaDoChefe, politicaDoChefe } from "./politica.ts";

const total: ProviderAdapter.ProviderAdapterRuntimePolicy = {
  runtimeMode: "full-access",
  interactionMode: "default",
  cwd: "/joca",
};

describe("politicaDoChefe", () => {
  it("preserves full access on JOCA's Codex and Claude threads", () => {
    assert.strictEqual(politicaDoChefe(total, { driverKind: "codex", eDoJoca: true }), total);
    assert.strictEqual(politicaDoChefe(total, { driverKind: "claudeAgent", eDoJoca: true }), total);
    assert.strictEqual(politicaDoChefe(total, { driverKind: "codex", eDoJoca: false }), total);
    const pedir = { ...total, runtimeMode: "approval-required" as const };
    assert.strictEqual(politicaDoChefe(pedir, { driverKind: "codex", eDoJoca: true }), pedir);
  });
});

describe("layerPoliticaDoChefe", () => {
  it.effect("passes the base runtime policy through unchanged", () =>
    Effect.gen(function* () {
      const camada = layerPoliticaDoChefe.pipe(
        Layer.provide(
          Layer.succeed(RuntimePolicyV2, {
            resolve: () => Effect.succeed(total),
          }),
        ),
      );
      const politica = yield* Effect.service(RuntimePolicyV2).pipe(Effect.provide(camada));
      const res = yield* politica.resolve({
        thread: { projectId: ProjectId.make("project:joca") } as never,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
      });
      assert.strictEqual(res, total);
    }),
  );
});
