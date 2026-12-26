import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { botDeTeste } from "./botDeTeste";

vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../state/threads", () => ({
  steadyNavigationThreadShellsAtom: null,
  steadyShellsHoldingAtom: null,
  threadEnvironment: {},
}));
vi.mock("../../state/presentation", () => ({ threadListEnvironmentsAtom: null }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: vi.fn() }));
vi.mock("../../state/thread-order", () => ({ threadArrangementOpenAtom: null }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../lib/useStableCallback", () => ({ useStableCallback: (fn: unknown) => fn }));

const { jocaChatsDaPasta, jocaPastaDoChat, jocaPlanoDoMovimento } = await import("./ordenarChats");

const mac = EnvironmentId.make("mac");
const windows = EnvironmentId.make("windows");

const chat = (
  environmentId: EnvironmentId,
  projectId: string,
  id: string,
  createdAt: string,
  extra: Partial<EnvironmentThreadShell> = {},
) =>
  makeThreadShellFixture({
    environmentId,
    projectId: ProjectId.make(projectId),
    id: ThreadId.make(id),
    createdAt,
    updatedAt: createdAt,
    ...extra,
  });

const app = {
  scopeKey: "app",
  title: "app",
  isScratch: false,
  memberProjectRefs: [
    { environmentId: mac, projectId: "app" },
    { environmentId: windows, projectId: "app-win" },
  ],
};
const site = { scopeKey: "site", title: "site", isScratch: false, memberProjectRefs: [] };

const shells = [
  chat(mac, "app", "a", "2026-11-01T09:00:00.000Z"),
  chat(windows, "app-win", "b", "2026-11-02T09:00:00.000Z"),
  chat(mac, "app", "c", "2026-11-03T09:00:00.000Z"),
  chat(mac, "app", "bot", "2026-11-04T09:00:00.000Z", {
    bot: botDeTeste,
  }),
  chat(mac, "app", "gone", "2026-11-05T09:00:00.000Z", { archivedAt: "2026-11-06T00:00:00.000Z" }),
  chat(mac, "other", "elsewhere", "2026-11-07T09:00:00.000Z"),
];
const chats = jocaChatsDaPasta(app, shells, null);
const ordem = (plano: ReadonlyArray<{ chave: string; orderKey: string }> | null) =>
  plano
    ?.toSorted((left, right) => left.orderKey.localeCompare(right.orderKey))
    .map(({ chave }) => chave);

describe("jocaChatsDaPasta", () => {
  it("lists the folder's normal chats of every machine, newest first, as Home does", () => {
    expect(chats.map((item) => item.id)).toEqual(["c", "b", "a"]);
    expect(jocaChatsDaPasta(app, shells, mac).map((item) => item.id)).toEqual(["c", "a"]);
  });

  it("finds a chat's folder by its project", () => {
    expect(jocaPastaDoChat([site, app], shells[1]!)?.scopeKey).toBe("app");
    expect(jocaPastaDoChat([site, app], shells[5]!)).toBeUndefined();
  });
});

describe("jocaPlanoDoMovimento", () => {
  const todas = new Set<string>([mac, windows]);

  it("up and down: the first move gives every chat of the folder a key, in the new order", () => {
    expect(
      ordem(jocaPlanoDoMovimento({ chats, movido: "mac:a", destino: "up", reordenaveis: todas })),
    ).toEqual(["mac:c", "mac:a", "windows:b"]);
    expect(
      ordem(jocaPlanoDoMovimento({ chats, movido: "mac:c", destino: "down", reordenaveis: todas })),
    ).toEqual(["windows:b", "mac:c", "mac:a"]);
  });

  it("before or after another chat of the folder", () => {
    expect(
      ordem(
        jocaPlanoDoMovimento({
          chats,
          movido: "mac:a",
          destino: { alvo: "mac:c", lado: "before" },
          reordenaveis: todas,
        }),
      ),
    ).toEqual(["mac:a", "mac:c", "windows:b"]);
    expect(
      ordem(
        jocaPlanoDoMovimento({
          chats,
          movido: "mac:c",
          destino: { alvo: "mac:a", lado: "after" },
          reordenaveis: todas,
        }),
      ),
    ).toEqual(["windows:b", "mac:a", "mac:c"]);
  });

  it("with stored keys, writes only the moved chat", () => {
    const arrumados = chats.map((item, index) => ({
      ...item,
      activeOrderKey: ["f", "m", "t"][index],
    }));
    const plano = jocaPlanoDoMovimento({
      chats: arrumados,
      movido: "mac:a",
      destino: "up",
      reordenaveis: todas,
    });
    expect(plano?.map(({ chave }) => chave)).toEqual(["mac:a"]);
  });

  it("refuses when a chat to write sits on a machine that cannot take the command", () => {
    expect(
      jocaPlanoDoMovimento({
        chats,
        movido: "mac:a",
        destino: "up",
        reordenaveis: new Set([mac]),
      }),
    ).toBeNull();
    expect(
      jocaPlanoDoMovimento({ chats, movido: "mac:c", destino: "up", reordenaveis: todas }),
    ).toBeNull();
  });
});
