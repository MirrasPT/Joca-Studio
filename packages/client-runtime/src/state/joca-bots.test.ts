import { describe, expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  type OrchestrationV2ThreadShell,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { idDaCopiaDoBot } from "@t3tools/shared/jocaBots";

import {
  aDesarquivar,
  agruparBots,
  type BotDoChat,
  botsSemPai,
  derivarBotsDoChat,
  type EstadoDoBot,
  estadoDoBot,
  rotuloDoEstado,
  rotuloDosBots,
  vizinhosDoBot,
} from "./joca-bots.ts";
import { botsThatStay, deletionTakes } from "./joca-bots-notices.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { ThreadSubagentOverviewRow } from "./threadSubagents.ts";

const aqui = EnvironmentId.make("environment-aqui");
const mac = EnvironmentId.make("environment-mac");
const chat = { environmentId: aqui, threadId: ThreadId.make("thread:chat") };

const fonte = (extra: Partial<OrchestrationV2ThreadShell> = {}) =>
  ({
    status: "completed",
    activeRunId: null,
    latestRunId: RunId.make("run-1"),
    pendingRuntimeRequest: null,
    ...extra,
  }) as OrchestrationV2ThreadShell;

const shell = (
  id: string,
  extra: Partial<EnvironmentThreadShell> = {},
  bot: Partial<NonNullable<EnvironmentThreadShell["bot"]>> = {},
) =>
  ({
    environmentId: aqui,
    id: ThreadId.make(id),
    title: id,
    archivedAt: null,
    deletedAt: null,
    source: fonte(),
    bot: {
      launcher: { environmentId: null, threadId: chat.threadId },
      assistantId: null,
      assistantEnvironmentId: null,
      launchedAt: "2026-12-01T10:00:00.000Z",
      promotedAt: null,
      promotedBy: null,
      ...bot,
    },
    ...extra,
  }) as EnvironmentThreadShell;

describe("estadoDoBot", () => {
  it.each([
    [{ status: "running", activeRunId: RunId.make("run-2") }, "working"],
    [{ status: "idle", latestRunId: null }, "new"],
    [{ status: "idle", latestRunId: null, handoffBlocked: true }, "working"],
    [{ pendingBackgroundTasks: [{ kind: "subagent" }] }, "working"],
    [{ pendingBackgroundTasks: [{ kind: "command", awaited: true }] }, "working"],
    [{ pendingBackgroundTasks: [{ kind: "command" }] }, "done"],
    [{ activeRunId: RunId.make("run-2"), pendingRuntimeRequest: { kind: "command" } }, "waiting"],
    [{}, "done"],
    [{ status: "failed" }, "failed"],
    [{ status: "interrupted" }, "stopped"],
    [{ status: "cancelled" }, "stopped"],
  ] as const)("reads %j as %s", (extra, estado) => {
    expect(estadoDoBot(fonte(extra as unknown as Partial<OrchestrationV2ThreadShell>))).toBe(
      estado,
    );
  });
});

const aTrabalhar = { source: fonte({ activeRunId: RunId.make("run-2"), status: "running" }) };
const de = (id: string, environmentId: EnvironmentId | null = null) => ({
  launcher: { environmentId, threadId: ThreadId.make(id) },
});

describe("bots of bots", () => {
  const arvore = [
    shell("novo", {}, { launchedAt: "2026-12-01T12:00:00.000Z" }),
    shell("pai", {}, { launchedAt: "2026-12-01T09:00:00.000Z" }),
    shell("filho", aTrabalhar, de("pai")),
    shell("neto", { ...aTrabalhar, environmentId: mac }, de("filho", aqui)),
  ];

  it("counts and lists them under the one that launched them, and stops the whole branch", () => {
    const lista = derivarBotsDoChat({ ref: chat, subagents: [], shells: arvore });
    expect(lista.bots.map((bot) => [bot.title, bot.depth])).toEqual([
      ["pai", 0],
      ["filho", 1],
      ["neto", 2],
      ["novo", 0],
    ]);
    expect(rotuloDosBots(lista)).toBe("4 bots");
    expect(
      lista.bots[0]!.stops.map(({ environmentId, target }) => [environmentId, target.input]),
    ).toEqual([
      [aqui, { threadId: "filho" }],
      [mac, { threadId: "neto" }],
    ]);
  });

  it("offers to stop what a finished bot left running, and keeps it out of the archive", () => {
    const { bots } = derivarBotsDoChat({
      ref: chat,
      subagents: [],
      shells: [
        shell("site", {
          source: fonte({ pendingBackgroundTasks: [{ taskId: "dev", kind: "command" }] }),
        }),
      ],
    });
    expect(bots).toMatchObject([
      { state: "done", canArchive: false, stops: [{ target: { input: { threadId: "site" } } }] },
    ]);
    expect(rotuloDoEstado(bots[0]!)).toBe("Has finished, left something running");
  });

  it("says why a finished bot was not handed over yet", () => {
    const { bots } = derivarBotsDoChat({
      ref: chat,
      subagents: [],
      shells: [shell("acabado")],
      held: [{ environmentId: null, threadId: ThreadId.make("acabado"), reason: "quiet-hours" }],
    });
    expect(rotuloDoEstado(bots[0]!)).toBe("Finished, not handed over yet: quiet hours");
  });

  it("finds the bots no open chat leads to, once that chat's machine arrived", () => {
    const shells = [
      shell("thread:chat", { bot: null }),
      shell("com-pai"),
      shell("sem-pai", {}, de("arquivado")),
      shell("arquivado", { bot: null, archivedAt: "2026-12-01T10:00:00.000Z" as never }),
      shell("do-mac", {}, de("longe", mac)),
      shell("promovido", {}, { ...de("arquivado"), promotedAt: "2026-12-01T11:00:00.000Z" }),
    ];
    const ids = (porChegar: boolean) =>
      botsSemPai(shells, (maquina) => porChegar && maquina === mac).map((key) =>
        key.slice(aqui.length + 1),
      );
    expect(ids(true)).toEqual(["sem-pai"]);
    expect(ids(false)).toEqual(["sem-pai", "do-mac"]);
  });

  it("brings a bot back after the chats above it, unless it comes with them", () => {
    const arquivado = (id: string, hora: number, bot: Parameters<typeof shell>[2] | null) =>
      shell(
        id,
        { archivedAt: `2026-12-01T${hora}:00:00.000Z` as never, ...(bot === null ? { bot } : {}) },
        bot ?? {},
      );
    const avo = arquivado("avo", 12, null);
    const pai = arquivado("pai-bot", 12, de("avo"));
    const antes = arquivado("antes", 10, de("pai-bot"));
    const depois = arquivado("depois", 13, de("pai-bot"));
    const todos = [avo, pai, antes, depois];
    const ids = (bot: EnvironmentThreadShell) => aDesarquivar(bot, todos).map(({ id }) => id);
    expect(ids(antes)).toEqual(["avo", "antes"]);
    expect(ids(depois)).toEqual(["avo"]);
  });

  it("warns what archiving leaves at work and what deleting takes", async () => {
    expect(botsThatStay([chat], arvore)).toBe("2 bots are still working");
    expect(botsThatStay([chat], [shell("acabado")])).toBeNull();
    const pasta = String.raw`C:\Users\dev\trabalho`;
    const guardado = shell("guardado", {
      worktreePath: pasta,
      archivedAt: "2026-12-01T10:00:00.000Z" as never,
    });
    const perguntar = (
      extra: ReadonlyArray<EnvironmentThreadShell> = [],
      outros: Partial<Parameters<typeof deletionTakes>[0]> = {},
    ) =>
      deletionTakes({
        refs: [chat],
        shells: [...arvore, ...extra],
        readArchive: async () => [guardado],
        readElsewhere: async () => null,
        isOffline: () => false,
        hasUnsavedWork: async ({ cwd }) => cwd === pasta,
        ...outros,
      });
    expect(await perguntar()).toEqual([
      "5 bots go with it.",
      "2 are still working, and stop there.",
      "1 work folder has changes not saved in git, and no chat will lead to it any more.",
    ]);
    // The one on the Mac stops when the Mac is back; what cannot be read is said, not left out.
    expect(
      await perguntar([], {
        isOffline: (maquina) => maquina === mac,
        readArchive: async () => null,
      }),
    ).toEqual([
      "4 bots go with it.",
      "The archive could not be read, so more bots may go with it.",
      "1 is still working, and stops there.",
      "1 is on another machine, which is off: it stops when that one is back.",
    ]);
    expect((await perguntar([], { hasUnsavedWork: async () => null })).at(-1)).toBe(
      "3 work folders could not be checked: they may have changes not saved in git.",
    );
    // This app reaches no Mac, but the server does, and knows one bot there this app never saw.
    const doServidor = (reachable: boolean) => ({
      isOffline: (maquina: EnvironmentId) => maquina === mac,
      readElsewhere: async () => ({
        bots: ["neto", "desconhecido"].map((id) => ({
          environmentId: mac,
          threadId: ThreadId.make(id),
          working: true,
        })),
        machines: [{ environmentId: mac, reachable }],
      }),
    });
    expect((await perguntar([], doServidor(true))).slice(0, 2)).toEqual([
      "6 bots go with it.",
      "3 are still working, and stop there.",
    ]);
    expect((await perguntar([], doServidor(false))).slice(0, 3)).toEqual([
      "6 bots go with it.",
      "1 is still working, and stops there.",
      "2 are on other machines, which are off: they stop when those are back.",
    ]);
    // Another chat keeps that folder.
    expect(await perguntar([shell("outro", { bot: null, worktreePath: pasta })])).toHaveLength(2);
  });
});

describe("agruparBots", () => {
  const bot = (key: string, state: EstadoDoBot, depth = 0) => ({ key, state, depth }) as BotDoChat;
  const ler = (bots: ReadonlyArray<BotDoChat>) => bots.map(({ key, depth }) => [key, depth]);

  it("puts each bot in the group of its own state, in the order it came", () => {
    const grupos = agruparBots([
      bot("pai", "working"),
      bot("pergunta", "waiting", 1),
      bot("neto", "working", 2),
      bot("novo", "new"),
      bot("falhou", "failed"),
      bot("parado", "stopped", 1),
      bot("feito", "done"),
    ]);
    expect(ler(grupos.precisamDeTi)).toEqual([["pergunta", 0]]);
    expect(ler(grupos.aTrabalhar)).toEqual([
      ["pai", 0],
      ["neto", 1],
      ["novo", 0],
    ]);
    expect(ler(grupos.terminados)).toEqual([
      ["falhou", 0],
      ["parado", 1],
      ["feito", 0],
    ]);
  });
});

describe("vizinhosDoBot", () => {
  it.each([
    ["a", { anterior: null, seguinte: "b", posicao: 1, total: 3 }],
    ["b", { anterior: "a", seguinte: "c", posicao: 2, total: 3 }],
    ["c", { anterior: "b", seguinte: null, posicao: 3, total: 3 }],
    ["fora", { anterior: null, seguinte: null, posicao: 0, total: 3 }],
  ])("stops at both ends, from %s", (id, esperado) => {
    expect(vizinhosDoBot(["a", "b", "c"], id)).toEqual(esperado);
  });
});

describe("derivarBotsDoChat", () => {
  it("lists this chat's bots on both machines, those that need the person first", () => {
    const lancadoDaqui = { launcher: { environmentId: aqui, threadId: chat.threadId } };
    const lista = derivarBotsDoChat({
      ref: chat,
      subagents: [],
      shells: [
        shell("acabado"),
        shell(
          "no-mac",
          {
            environmentId: mac,
            source: fonte({ pendingRuntimeRequest: { kind: "command" } as never }),
          },
          lancadoDaqui,
        ),
        // The same thread id on the other machine is another chat.
        shell("de-outro-chat", { environmentId: mac }),
        shell("arquivado", { archivedAt: "2026-12-01T10:00:00.000Z" as never }),
        shell("chat-normal", { bot: null }),
        shell("promovido", {}, { promotedAt: "2026-12-01T11:00:00.000Z" }),
      ],
    });
    expect(lista.bots.map((bot) => [bot.title, bot.state, bot.environmentId])).toEqual([
      ["no-mac", "waiting", mac],
      ["acabado", "done", aqui],
    ]);
    expect(lista.promoted.map((bot) => bot.title)).toEqual(["promovido"]);
    expect(rotuloDosBots(lista)).toBe("1 waiting");
  });

  it("shows a subagent once, as gone, after a copy of it became a chat", () => {
    const filho = ThreadId.make("thread:filho");
    const linha = {
      key: "filho",
      childThreadId: filho,
      childShell: null,
      subagent: null,
      workflowGroup: null,
      status: "completed",
      stopTarget: null,
      sortTimeMs: 0,
      depth: 0,
    } as unknown as ThreadSubagentOverviewRow;
    const antes = derivarBotsDoChat({ ref: chat, subagents: [linha], shells: [] });
    expect(antes.bots).toMatchObject([{ state: "done", copies: true, canPromote: true }]);
    const depois = derivarBotsDoChat({
      ref: chat,
      subagents: [linha],
      shells: [shell(idDaCopiaDoBot(filho), { bot: null })],
    });
    expect(depois.bots).toEqual([]);
    expect(depois.promoted).toHaveLength(1);
  });
});
