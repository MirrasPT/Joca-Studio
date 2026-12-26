import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { jocaContasParaContinuar, jocaParadaPeloLimite } from "./joca-limite.ts";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");
const LATER = "2026-12-23T18:00:00.000Z";

const account = (
  id: string,
  driver: string,
  models: ReadonlyArray<string>,
  extra: Partial<ServerProvider> = {},
  windows: ReadonlyArray<Pick<ServerProviderUsageWindow, "id" | "usedPercent" | "resetsAt">> = [],
): ServerProvider =>
  ({
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: models.map((slug) => ({ slug, name: slug })),
    usageLimits: { checkedAt: "2026-12-23T11:00:00.000Z", windows },
    ...extra,
  }) as ServerProvider;

const offered = (
  providers: ReadonlyArray<ServerProvider>,
  input: Partial<Parameters<typeof jocaContasParaContinuar>[0]> = {},
) =>
  jocaContasParaContinuar({
    providers,
    settings: {
      providerInstances: Object.fromEntries(
        providers.map((provider) => [provider.instanceId, { driver: provider.driver }]),
      ),
      projectSettingsOverrides: {},
    } as never,
    projectId: null,
    stopped: { instanceId: ProviderInstanceId.make("claude"), model: "claude-opus" },
    runtimeMode: "approval-required",
    interactionMode: "default",
    canHandOff: true,
    ofAssistant: false,
    now: NOW,
    ...input,
  }).map(
    ({ provider, models }) => `${provider.instanceId}: ${models.map((m) => m.slug).join(" ")}`,
  );

const claude = account("claude", "claudeAgent", ["claude-opus", "claude-sonnet"]);
const codex = account("codex", "codex", ["gpt"]);

describe("the models offered to go on with", () => {
  it("leaves out the account that ran out, unless its usage blames one model", () => {
    expect(offered([claude, codex])).toEqual(["codex: gpt"]);
    const onlyOpus = account("claude", "claudeAgent", ["claude-opus", "claude-sonnet"], {}, [
      { id: "seven_day_opus", usedPercent: 100, resetsAt: LATER },
    ]);
    expect(offered([onlyOpus, codex])).toEqual(["claude: claude-sonnet", "codex: gpt"]);
    const everything = account("claude", "claudeAgent", ["claude-opus", "claude-sonnet"], {}, [
      { id: "five_hour", usedPercent: 100, resetsAt: LATER },
    ]);
    expect(offered([everything, codex])).toEqual(["codex: gpt"]);
  });

  it("offers only connected accounts with something left", () => {
    expect(
      offered([
        claude,
        account("out", "codex", ["gpt"], {}, [
          { id: "primary", usedPercent: 100, resetsAt: LATER },
        ]),
        account("signed-out", "codex", ["gpt"], { auth: { status: "unauthenticated" } }),
        account("off", "codex", ["gpt"], { enabled: false }),
        account("broken", "codex", ["gpt"], { status: "error" }),
        account("back", "codex", ["gpt"], {}, [
          { id: "primary", usedPercent: 100, resetsAt: "2026-12-23T09:00:00.000Z" },
        ]),
      ]),
    ).toEqual(["back: gpt"]);
  });

  it("goes on with only what an assistant can use in an assistant's chat", () => {
    const other = account("other", "acpRegistry", ["any"]);
    expect(offered([claude, codex, other])).toEqual(["codex: gpt", "other: any"]);
    expect(offered([claude, codex, other], { ofAssistant: true })).toEqual(["codex: gpt"]);
  });

  it("never offers one that would be allowed more than the chat was", () => {
    const open = account("open", "acp", ["any"], { supportedRuntimeModes: ["full-access"] });
    const noPlan = account("no-plan", "acp", ["any"], { showInteractionModeToggle: false });
    expect(offered([claude, codex, open])).toEqual(["codex: gpt"]);
    expect(offered([claude, codex, open], { runtimeMode: "full-access" })).toEqual([
      "codex: gpt",
      "open: any",
    ]);
    expect(offered([claude, codex, noPlan], { interactionMode: "plan" })).toEqual(["codex: gpt"]);
  });

  it("stays with the same kind of agent where the chat cannot be handed over", () => {
    const second = account("claude-work", "claudeAgent", ["claude-opus"]);
    expect(offered([claude, codex, second], { canHandOff: false })).toEqual([
      "claude-work: claude-opus",
    ]);
  });
});

describe("when going on with another model is offered", () => {
  type Projection = Parameters<typeof jocaParadaPeloLimite>[0];
  const run = (id: string, ordinal: number, extra: object = {}) => ({
    id,
    ordinal,
    status: "failed",
    rootNodeId: `node-${id}`,
    userMessageId: `message-${id}`,
    ...extra,
  });
  const failure = (runId: string, failureClass = "usage_limit") => ({
    type: "error",
    status: "failed",
    runId,
    nodeId: `node-${runId}`,
    ordinal: 1,
    failure: { class: failureClass },
  });
  const projection = (extra: object = {}): Projection =>
    ({
      thread: { archivedAt: null, deletedAt: null },
      runs: [run("one", 1)],
      turnItems: [failure("one")],
      messages: [{ id: "message-one" }],
      runtimeRequests: [],
      ...extra,
    }) as unknown as Projection;

  it("goes on from the run a usage limit stopped", () => {
    expect(jocaParadaPeloLimite(projection())?.id).toBe("one");
  });

  it("stays away from routines, pending questions and other failures", () => {
    const routine = { id: "message-one", scheduledTaskId: "task" };
    expect(jocaParadaPeloLimite(projection({ messages: [routine] }))).toBeNull();
    // A routine's run that was already retried once is still the routine's.
    expect(
      jocaParadaPeloLimite(
        projection({
          runs: [run("one", 1), run("two", 2, { usageLimitContinuationOfRunId: "one" })],
          turnItems: [failure("two")],
          messages: [routine, { id: "message-two" }],
        }),
      ),
    ).toBeNull();
    expect(
      jocaParadaPeloLimite(projection({ runtimeRequests: [{ status: "pending" }] })),
    ).toBeNull();
    expect(
      jocaParadaPeloLimite(projection({ turnItems: [failure("one", "provider_error")] })),
    ).toBeNull();
    expect(
      jocaParadaPeloLimite(projection({ runs: [run("one", 1, { status: "completed" })] })),
    ).toBeNull();
  });
});
