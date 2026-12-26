import { type OrchestrationV2AppThreadLineage, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  jocaAttentionRank,
  jocaChaveDoChat,
  jocaContagemDoBot,
  jocaFolders,
  jocaOrdemManual,
  jocaPlanoNaPasta,
  type JocaChatOrdenavel,
} from "./jocaPastas.ts";

const group = (key: string, options: { readonly isScratch?: true; archived?: boolean } = {}) => ({
  key,
  archived: options.archived ?? false,
  ...(options.isScratch ? { isScratch: options.isScratch } : {}),
  memberProjectRefs: [{ environmentId: "env", projectId: key }],
});

const lineage: OrchestrationV2AppThreadLineage = {
  parentThreadId: null,
  relationshipToParent: null,
  rootThreadId: ThreadId.make("root"),
};

interface ThreadExtra {
  readonly activeOrderKey?: string;
  readonly bot?: { readonly promotedAt: string | null };
}

const thread = (
  id: string,
  projectId: string,
  createdAt: string,
  status = "ready",
  extra: ThreadExtra = {},
) => ({
  id,
  environmentId: "env",
  projectId,
  createdAt,
  status,
  lineage,
  ...extra,
});

const ids = (
  folders: ReturnType<typeof jocaFolders<ReturnType<typeof group>, ReturnType<typeof thread>>>,
) =>
  folders.map((folder) => ({
    folder: folder.group.key,
    threads: folder.threads.map((t) => t.id),
    ...(folder.botThreads.length > 0 ? { bot: folder.botThreads.map((t) => t.id) } : {}),
  }));

const options = {
  keepEmpty: (candidate: ReturnType<typeof group>) => !candidate.archived,
  attention: (candidate: ReturnType<typeof thread>) => jocaAttentionRank(candidate.status),
};

describe("jocaAttentionRank", () => {
  it("ranks waiting on the owner over working over the rest", () => {
    expect(
      ["approval", "input", "request", "preparing", "working", "waiting", "failed", "ready"].map(
        jocaAttentionRank,
      ),
    ).toEqual([2, 2, 2, 1, 1, 1, 0, 0]);
  });
});

describe("jocaFolders", () => {
  it("puts loose threads first by attention and project threads in the manual order", () => {
    const groups = [group("app"), group("scratch", { isScratch: true }), group("site")];
    const threads = [
      thread("app-new", "app", "2026-11-12T09:00:00.000Z", "approval"),
      thread("loose-ready", "scratch", "2026-11-01T09:00:00.000Z"),
      thread("app-old", "app", "2026-11-01T09:00:00.000Z"),
      thread("loose-input", "scratch", "2026-11-09T09:00:00.000Z", "input"),
      thread("loose-working", "scratch", "2026-11-05T09:00:00.000Z", "working"),
    ];

    expect(ids(jocaFolders(groups, threads, options))).toEqual([
      { folder: "scratch", threads: ["loose-input", "loose-working", "loose-ready"] },
      { folder: "app", threads: ["app-new", "app-old"] },
      { folder: "site", threads: [] },
    ]);
  });

  // JOCA: ordenacao-sidebar
  it("lists project threads in the given order and still puts loose ones by attention", () => {
    const groups = [group("scratch", { isScratch: true }), group("app")];
    const threads = [
      thread("app-old", "app", "2026-11-01T09:00:00.000Z"),
      thread("loose-ready", "scratch", "2026-11-09T09:00:00.000Z"),
      thread("app-new", "app", "2026-11-12T09:00:00.000Z"),
      thread("loose-input", "scratch", "2026-11-01T09:00:00.000Z", "input"),
    ];
    const oldestFirst = (list: readonly ReturnType<typeof thread>[]) =>
      [...list].sort((left, right) => left.createdAt.localeCompare(right.createdAt));

    expect(ids(jocaFolders(groups, threads, { ...options, sort: oldestFirst }))).toEqual([
      { folder: "scratch", threads: ["loose-input", "loose-ready"] },
      { folder: "app", threads: ["app-old", "app-new"] },
    ]);
  });

  it("keeps an empty folder only when asked and leaves out threads with no folder", () => {
    const groups = [
      group("open"),
      group("archived", { archived: true }),
      group("busy", { archived: true }),
    ];
    const threads = [
      thread("kept", "busy", "2026-11-01T09:00:00.000Z"),
      thread("orphan", "unknown", "2026-11-01T09:00:00.000Z"),
    ];

    expect(ids(jocaFolders(groups, threads, options))).toEqual([
      { folder: "open", threads: [] },
      { folder: "busy", threads: ["kept"] },
    ]);
  });

  it("breaks ties by id, whatever order the threads arrive in", () => {
    const sameTime = "2026-11-10T09:00:00.000Z";
    const threads = [thread("b", "app", sameTime), thread("a", "app", sameTime)];

    expect(ids(jocaFolders([group("app")], threads, options))).toEqual([
      { folder: "app", threads: ["a", "b"] },
    ]);
    expect(ids(jocaFolders([group("app")], threads.toReversed(), options))).toEqual([
      { folder: "app", threads: ["a", "b"] },
    ]);
  });
});

// JOCA: BARRA-CHATS
describe("jocaFolders bot chats", () => {
  const bot = (id: string, projectId: string, createdAt: string, status = "ready") =>
    thread(id, projectId, createdAt, status, { bot: { promotedAt: null } });

  it("moves the bot chats of each folder to botThreads, in the manual order", () => {
    const threads = [
      thread("mine", "app", "2026-11-01T09:00:00.000Z"),
      bot("worker", "app", "2026-11-10T09:00:00.000Z", "working"),
      bot("older-worker", "app", "2026-11-02T09:00:00.000Z"),
      thread("promoted", "app", "2026-11-03T09:00:00.000Z", "ready", {
        bot: { promotedAt: "2026-11-04T09:00:00.000Z" },
      }),
      bot("loose-worker", "scratch", "2026-11-05T09:00:00.000Z"),
    ];

    expect(
      ids(jocaFolders([group("scratch", { isScratch: true }), group("app")], threads, options)),
    ).toEqual([
      { folder: "scratch", threads: [], bot: ["loose-worker"] },
      { folder: "app", threads: ["promoted", "mine"], bot: ["worker", "older-worker"] },
    ]);
  });

  it("keeps a folder that only has bot chats", () => {
    expect(
      ids(
        jocaFolders(
          [group("busy", { archived: true })],
          [bot("worker", "busy", "2026-11-05T09:00:00.000Z")],
          options,
        ),
      ),
    ).toEqual([{ folder: "busy", threads: [], bot: ["worker"] }]);
  });

  it("leaves side chats out of the bot group", () => {
    const side = {
      ...bot("side", "app", "2026-11-05T09:00:00.000Z"),
      lineage: { ...lineage, sideChat: true },
    };
    const [folder] = jocaFolders([group("app")], [side], options);
    expect(folder?.botThreads).toEqual([]);
  });
});

describe("jocaOrdemManual", () => {
  it("puts the newest unarranged chat on top, then the stored keys", () => {
    const arranged = [
      thread("b", "app", "2026-11-01T09:00:00.000Z", "ready", { activeOrderKey: "s" }),
      thread("a", "app", "2026-11-02T09:00:00.000Z", "ready", { activeOrderKey: "f" }),
    ];
    const fresh = thread("new", "app", "2026-11-20T09:00:00.000Z");
    const older = thread("older", "app", "2026-11-15T09:00:00.000Z");

    expect(jocaOrdemManual([...arranged, older, fresh]).map((t) => t.id)).toEqual([
      "new",
      "older",
      "a",
      "b",
    ]);
  });
});

describe("jocaPlanoNaPasta", () => {
  const chat = (id: string, createdAt: string, activeOrderKey?: string): JocaChatOrdenavel => ({
    environmentId: "env",
    id,
    createdAt,
    ...(activeOrderKey === undefined ? {} : { activeOrderKey }),
  });
  const todos = (chats: readonly JocaChatOrdenavel[]) => new Set(chats.map(jocaChaveDoChat));
  const aplica = (
    chats: readonly JocaChatOrdenavel[],
    plano: ReadonlyArray<{ readonly chave: string; readonly orderKey: string }>,
  ) =>
    jocaOrdemManual(
      chats.map((c) => {
        const novo = plano.find((p) => p.chave === jocaChaveDoChat(c));
        return novo ? { ...c, activeOrderKey: novo.orderKey } : c;
      }),
    ).map((c) => c.id);

  it("writes a key to every chat on the first move in a folder with none", () => {
    const ordenados = jocaOrdemManual([
      chat("a", "2026-11-03T09:00:00.000Z"),
      chat("b", "2026-11-02T09:00:00.000Z"),
      chat("c", "2026-11-01T09:00:00.000Z"),
    ]);
    const plano = jocaPlanoNaPasta({
      ordenados,
      movido: "env:c",
      destino: { alvo: "env:a", lado: "before" },
      gravaveis: todos(ordenados),
    });

    expect(plano).toHaveLength(3);
    expect(aplica(ordenados, plano!)).toEqual(["c", "a", "b"]);
  });

  it("writes only the moved chat when the folder already has keys", () => {
    const ordenados = jocaOrdemManual([
      chat("a", "2026-11-03T09:00:00.000Z", "f"),
      chat("b", "2026-11-02T09:00:00.000Z", "m"),
      chat("c", "2026-11-01T09:00:00.000Z", "s"),
    ]);
    const plano = jocaPlanoNaPasta({
      ordenados,
      movido: "env:a",
      destino: "down",
      gravaveis: todos(ordenados),
    });

    expect(plano?.map((p) => p.chave)).toEqual(["env:a"]);
    expect(aplica(ordenados, plano!)).toEqual(["b", "a", "c"]);
  });

  it("puts a new chat on top of a folder already arranged", () => {
    const ordenados = [
      chat("a", "2026-11-03T09:00:00.000Z", "f"),
      chat("b", "2026-11-02T09:00:00.000Z", "m"),
    ];
    expect(
      jocaOrdemManual([...ordenados, chat("new", "2026-11-01T09:00:00.000Z")]).map((c) => c.id),
    ).toEqual(["new", "a", "b"]);
  });

  it("refuses a move up from the top, a move to the same place and an unknown chat", () => {
    const ordenados = [
      chat("a", "2026-11-03T09:00:00.000Z", "f"),
      chat("b", "2026-11-02T09:00:00.000Z", "m"),
    ];
    const gravaveis = todos(ordenados);
    expect(jocaPlanoNaPasta({ ordenados, movido: "env:a", destino: "up", gravaveis })).toBeNull();
    expect(jocaPlanoNaPasta({ ordenados, movido: "env:b", destino: "down", gravaveis })).toBeNull();
    expect(
      jocaPlanoNaPasta({
        ordenados,
        movido: "env:a",
        destino: { alvo: "env:b", lado: "before" },
        gravaveis,
      }),
    ).toBeNull();
    expect(jocaPlanoNaPasta({ ordenados, movido: "env:x", destino: "up", gravaveis })).toBeNull();
  });

  it("refuses when a chat to write is on a machine that cannot take the command", () => {
    const ordenados = jocaOrdemManual([
      chat("a", "2026-11-03T09:00:00.000Z"),
      chat("b", "2026-11-02T09:00:00.000Z"),
    ]);
    expect(
      jocaPlanoNaPasta({
        ordenados,
        movido: "env:b",
        destino: "up",
        gravaveis: new Set(["env:b"]),
      }),
    ).toBeNull();
  });
});

describe("jocaContagemDoBot", () => {
  it("counts working, waiting and failed chats", () => {
    expect(
      jocaContagemDoBot(["approval", "input", "working", "failed", "limited", "ready"]),
    ).toEqual({ total: 6, aTrabalhar: 1, aEspera: 2, comErro: 2 });
  });
});
