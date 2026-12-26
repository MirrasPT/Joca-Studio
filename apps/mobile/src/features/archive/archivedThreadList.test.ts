import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../test-fixtures";
import { buildArchivedThreadGroups } from "./archivedThreadList";

const environmentId = EnvironmentId.make("mac");
const project = (id: string, archivedAt: string | null) => ({
  id: ProjectId.make(id),
  title: id,
  workspaceRoot: `/workspaces/${id}`,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
  archivedAt,
});

describe("buildArchivedThreadGroups", () => {
  // JOCA: ARQ
  it("lists an archived project without archived chats, but not an open one", () => {
    const groups = buildArchivedThreadGroups({
      snapshots: [
        {
          environmentId,
          snapshot: {
            schemaVersion: 1,
            snapshotSequence: 0,
            projects: [
              project("arquivado", "2026-11-10T10:00:00.000Z"),
              project("aberto", null),
              project("com-chat", null),
            ],
            threads: [
              makeRawThreadShell({
                id: ThreadId.make("chat"),
                projectId: ProjectId.make("com-chat"),
                archivedAt: DateTime.makeUnsafe("2026-11-09T10:00:00.000Z"),
              }),
            ],
          },
        },
      ],
      environmentLabels: {},
      environmentId: null,
      searchQuery: "",
      sortOrder: "newest",
    });
    expect(groups.map((group) => [group.project.id, group.threads.map((t) => t.id)])).toEqual([
      ["arquivado", []],
      ["com-chat", ["chat"]],
    ]);
  });

  // JOCA: MULTI-PC
  it("joins the same project on two machines into one group with both machines' chats", () => {
    const windowsId = EnvironmentId.make("windows");
    const groups = buildArchivedThreadGroups({
      snapshots: [
        {
          environmentId,
          snapshot: {
            schemaVersion: 1,
            snapshotSequence: 0,
            projects: [project("site", null)],
            threads: [
              makeRawThreadShell({
                id: ThreadId.make("chat-mac"),
                projectId: ProjectId.make("site"),
                archivedAt: DateTime.makeUnsafe("2026-11-09T10:00:00.000Z"),
              }),
            ],
          },
        },
        {
          environmentId: windowsId,
          snapshot: {
            schemaVersion: 1,
            snapshotSequence: 0,
            projects: [{ ...project("site-win", null), title: "site" }],
            threads: [
              makeRawThreadShell({
                id: ThreadId.make("chat-windows"),
                projectId: ProjectId.make("site-win"),
                archivedAt: DateTime.makeUnsafe("2026-11-10T10:00:00.000Z"),
              }),
            ],
          },
        },
      ],
      environmentLabels: { mac: "Mac", windows: "Windows" },
      environmentId: null,
      searchQuery: "",
      sortOrder: "newest",
    });
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members.map((member) => member.environmentId)).toEqual(["mac", "windows"]);
    expect(groups[0]!.threads.map((thread) => [thread.environmentId, thread.id])).toEqual([
      ["windows", "chat-windows"],
      ["mac", "chat-mac"],
    ]);
  });
});
