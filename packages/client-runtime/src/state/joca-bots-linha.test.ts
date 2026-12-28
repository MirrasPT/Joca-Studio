import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { threadKey } from "./entities.ts";
import {
  chatDoBot,
  desdeDoBot,
  fazDoBot,
  ordemDoPainel,
  ordemGuardada,
} from "./joca-bots-linha.ts";
import type { BotDoChat, EstadoDoBot } from "./joca-bots.ts";
import type { EnvironmentThreadShell } from "./models.ts";

const environmentId = EnvironmentId.make("mac");
const bot = (key: string, state: EstadoDoBot, depth = 0, alone = false): BotDoChat => ({
  key,
  ref: alone ? null : { environmentId, threadId: ThreadId.make(key) },
  environmentId,
  machineLabel: null,
  title: key,
  state,
  held: null,
  depth,
  copies: false,
  canPromote: true,
  canArchive: true,
  leftRunning: false,
  stops: [],
});
const shell = (source: Record<string, unknown>) =>
  ({ updatedAt: "2026-01-01T09:00:00.000Z", source }) as unknown as EnvironmentThreadShell;
const at = (hour: number) => DateTime.makeUnsafe(`2026-01-01T1${hour}:00:00.000Z`);

describe("the bots panel", () => {
  it("opens in the order it shows them, without those with no chat", () => {
    const bots = [
      bot("done", "done"),
      bot("working", "working"),
      bot("agent", "working", 0, true),
      bot("waiting", "waiting"),
    ];
    expect(ordemDoPainel(bots)).toEqual(
      ["waiting", "working", "done"].map((id) =>
        threadKey({ environmentId, threadId: ThreadId.make(id) }),
      ),
    );
  });

  it("keeps its order while one goes through it", () => {
    expect(ordemGuardada(["a", "b", "c"], ["d", "c", "a"])).toEqual(["a", "c", "d"]);
  });

  it("finds the chat of a launched bot, whose list entry has no origin", () => {
    const launched = {
      environmentId,
      bot: { launcher: { threadId: ThreadId.make("chat") }, promotedAt: null },
      source: { lineage: { relationshipToParent: "root", parentThreadId: null }, forkedFrom: null },
    } as unknown as EnvironmentThreadShell;
    expect(chatDoBot(launched)).toEqual({ environmentId, threadId: "chat" });
  });

  it("counts each state from when it began", () => {
    const times = shell({
      pendingRuntimeRequest: { createdAt: at(3) },
      activityRunStartedAt: at(2),
      latestRunStartedAt: at(1),
      latestRunCompletedAt: at(4),
    });
    expect(desdeDoBot("new", times)).toBeNull();
    expect(desdeDoBot("waiting", times)).toBe("2026-01-01T13:00:00.000Z");
    expect(desdeDoBot("working", times)).toBe("2026-01-01T12:00:00.000Z");
    expect(desdeDoBot("done", times)).toBe("2026-01-01T14:00:00.000Z");
    expect(desdeDoBot("done", shell({}))).toBe("2026-01-01T09:00:00.000Z");
  });

  it("says why it failed, or its last words in plain text, never what it was asked", () => {
    const said = (role: string, text: string, lastError: string | null = null) =>
      shell({ lastError, latestVisibleMessage: { role, text } });
    expect(fazDoBot("done", said("assistant", "## Pronto\n\n- **24** [fotos](a.png)"))).toBe(
      "Pronto 24 fotos",
    );
    expect(fazDoBot("failed", said("assistant", "antes", "Sem rede"))).toBe("Sem rede");
    expect(fazDoBot("working", said("user", "Trata as fotos"))).toBe("");
  });
});
