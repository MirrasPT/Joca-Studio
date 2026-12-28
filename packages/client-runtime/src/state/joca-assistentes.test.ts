import { EnvironmentId, type JocaAssistantsSnapshot, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  createJocaAssistantsListAtom,
  jocaAssistantActivity,
  jocaAssistantOfChat,
  jocaCreationMachine,
  jocaEmptyAssistantsList,
  readJocaField,
  writeJocaField,
} from "./joca-assistentes.ts";
import {
  createJocaAssistantPlacesAtom,
  listedInChats,
  withoutPermanentChatActions,
} from "./joca-chats.ts";

const mac = EnvironmentId.make("mac");
const windows = EnvironmentId.make("windows");

const snapshot = (...names: ReadonlyArray<string>) =>
  AsyncResult.success({
    suspendedAt: null,
    assistants: names.map((name) => ({ id: name.toLowerCase(), name, state: "ready" })),
  } as unknown as JocaAssistantsSnapshot);

const read = (
  results: Record<string, AsyncResult.AsyncResult<JocaAssistantsSnapshot, string>>,
  connected: ReadonlyArray<EnvironmentId>,
) =>
  AtomRegistry.make().get(
    createJocaAssistantsListAtom({
      identitiesAtom: Atom.make([
        { environmentId: mac, label: "Mac" },
        { environmentId: windows, label: "Windows" },
      ]),
      connectedIdsAtom: Atom.make(connected),
      assistantsAtom: (id) => Atom.make(results[id]!),
      permissionsAtom: () => Atom.make(AsyncResult.initial<never, never>()),
    }),
  );

describe("the list of assistants", () => {
  it("joins two machines, and keeps one that is off in view", () => {
    const list = read({ mac: snapshot("Rui"), windows: snapshot("Ana") }, [mac]);
    expect(
      list.assistants.map(({ assistant, machine, connected }) => [
        assistant.name,
        machine,
        connected,
      ]),
    ).toEqual([
      ["Ana", "Windows", false],
      ["Rui", "Mac", true],
    ]);
    expect(list.machines.map(({ label }) => label)).toEqual(["Mac"]);
  });

  it("names the machines still stopped because they came from a backup, assistants or not", () => {
    const restored = AsyncResult.success({
      suspendedAt: "2026-12-23T10:00:00.000Z",
      suspendedByRestore: true,
      assistants: [],
    } as unknown as JocaAssistantsSnapshot);
    expect(read({ mac: snapshot("Rui"), windows: restored }, [mac]).restored).toEqual([windows]);
  });

  it("is empty only once a machine has answered", () => {
    const initial = AsyncResult.initial<JocaAssistantsSnapshot, string>();
    expect(read({ mac: initial, windows: initial }, [mac])).toMatchObject({ loading: true });
    expect(read({ mac: snapshot(), windows: initial }, [mac])).toMatchObject({
      loading: false,
      failed: false,
      assistants: [],
    });
  });
});

describe("without a connected machine", () => {
  const initial = AsyncResult.initial<JocaAssistantsSnapshot, string>();

  it("never says there are no assistants", () => {
    const empty = (
      first: AsyncResult.AsyncResult<JocaAssistantsSnapshot, string>,
      connected: ReadonlyArray<EnvironmentId>,
    ) => jocaEmptyAssistantsList(read({ mac: first, windows: initial }, connected));
    expect(empty(initial, [])).toBe("disconnected");
    // It had answered with none, and is now off.
    expect(empty(snapshot(), [])).toBe("disconnected");
    expect(empty(snapshot(), [mac])).toBe("none");
    expect(empty(initial, [mac])).toBe("loading");
  });

  it("keeps a new assistant on the machine it was being written for", () => {
    const both = read({ mac: snapshot(), windows: snapshot() }, [mac, windows]).machines;
    const { machine } = jocaCreationMachine(null, both);
    expect(machine?.environmentId).toBe(mac);
    expect(jocaCreationMachine(machine, [])).toEqual({ machine, connected: false });
    expect(jocaCreationMachine(machine, both.slice(1))).toEqual({ machine, connected: false });
    expect(jocaCreationMachine(machine, both)).toEqual({ machine, connected: true });
  });
});

describe("a chat in an assistant's folder", () => {
  const chat = (id: string) => ({
    environmentId: mac,
    projectId: "folder",
    id: ThreadId.make(id),
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
  });
  const listed = (
    assistants: AsyncResult.AsyncResult<JocaAssistantsSnapshot, string>,
    routines: ReadonlyArray<string> = [],
    searching = false,
  ) => {
    const places = AtomRegistry.make().get(
      createJocaAssistantPlacesAtom({
        configsAtom: Atom.make(
          new Map([[mac, { jocaWorkspaceRoot: undefined, jocaAssistantProjectIds: ["folder"] }]]),
        ) as never,
        projectsAtom: Atom.make([]),
        assistantsAtom: Atom.make(read({ mac: assistants, windows: AsyncResult.initial() }, [mac])),
      }),
    );
    const chats = [chat("permanent"), chat("other")];
    return listedInChats(chats, places, new Set(routines), searching).map(({ id }) => id);
  };
  const answer = (state: string, mainThreadId: string | null) =>
    AsyncResult.success({
      suspendedAt: null,
      assistants: [{ id: "ana", name: "Ana", state, projectId: "folder", mainThreadId }],
    } as unknown as JocaAssistantsSnapshot);

  it("never offers to delete or take away the permanent one", () => {
    const menu: { id: string; subactions?: { id: string }[] }[] = [
      { id: "settle" },
      { id: "select" },
      { id: "organize-menu", subactions: [{ id: "move-workspace" }, { id: "arrange" }] },
      { id: "hand-off-menu", subactions: [{ id: "continue-elsewhere" }, { id: "share-guest" }] },
      { id: "archive" },
      { id: "delete" },
    ];
    expect(withoutPermanentChatActions(menu)).toEqual([
      { id: "settle" },
      { id: "organize-menu", subactions: [{ id: "arrange" }] },
      { id: "hand-off-menu", subactions: [{ id: "share-guest" }] },
    ]);
  });

  it("is found by a search, also the permanent one", () => {
    expect(listed(answer("ready", "permanent"), [], true)).toEqual(["permanent", "other"]);
  });

  it("shows once its machine says which chat is the permanent one, which never does", () => {
    expect(listed(AsyncResult.initial())).toEqual([]);
    expect(listed(answer("creating", null))).toEqual([]);
    expect(listed(answer("ready", "permanent"))).toEqual(["other"]);
    expect(listed(answer("deleting", "permanent"))).toEqual(["other"]);
  });

  it("stays for the routines' group when a routine runs in it", () => {
    expect(listed(AsyncResult.initial(), ["mac:other"])).toEqual(["other"]);
  });
});

it("says the most urgent thing first", () => {
  const item = {
    connected: true,
    suspended: false,
    openRequests: 0,
    assistant: { state: "ready" as const },
  };
  expect(jocaAssistantActivity(item, null)).toBe("free");
  expect(jocaAssistantActivity({ ...item, openRequests: 1 }, null)).toBe("waiting");
  expect(jocaAssistantActivity({ ...item, openRequests: 1, suspended: true }, null)).toBe(
    "suspended",
  );
  expect(jocaAssistantActivity({ ...item, openRequests: 1, connected: false }, null)).toBe("off");
});

it("finds whose computer a chat uses, never one of another machine by its folder", () => {
  const listed = [
    {
      environmentId: mac,
      assistant: { id: "ana", mainThreadId: "permanent", projectId: "folder" },
    },
  ] as unknown as Parameters<typeof jocaAssistantOfChat>[0];
  const of = (
    environmentId: EnvironmentId,
    threadId: string,
    projectId: string | null,
    launcher: string | null = null,
  ) =>
    jocaAssistantOfChat(listed, {
      environmentId,
      threadId,
      projectId,
      launcher: launcher === null ? null : { environmentId: mac, threadId: launcher },
    })?.assistant.id ?? null;
  expect(of(mac, "permanent", null)).toBe("ana");
  expect(of(mac, "other", "folder")).toBe("ana");
  expect(of(windows, "bot", "elsewhere", "permanent")).toBe("ana");
  expect(of(windows, "permanent", "folder")).toBeNull();
  expect(of(mac, "other", "elsewhere")).toBeNull();
});

it("notices that another device saved the field while it was being written", () => {
  const edit = writeJocaField(writeJocaField(null, "Ana", "Ana M"), "Ana", "Ana Maria");
  expect(readJocaField(edit, "Ana")).toEqual({ value: "Ana Maria", edited: true, conflict: false });
  expect(readJocaField(edit, "Rita")).toMatchObject({ value: "Ana Maria", conflict: true });
  expect(readJocaField(edit, "Ana Maria")).toMatchObject({ edited: false, conflict: false });
});
