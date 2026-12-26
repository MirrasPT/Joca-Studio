// oxlint-disable effecttsgo/node-builtin-import -- folder links and junctions need the real disk
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  type JocaFileRootRef,
  type JocaFilesChangeInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import * as KnownWorkspaces from "../../workspace/KnownWorkspaces.ts";
import * as JocaFicheiros from "./JocaFicheiros.ts";
import { isWithinCanonicalRoot, validateEntryName } from "./pathGuard.ts";
import * as rpc from "./rpc.ts";
import { makeMoveToOsTrash } from "./trash.ts";

const human = { callerKind: "human-session" } as const;
const DOCUMENTS = { kind: "host", rootId: "place:documents" } as const;
/** A drive that holds the project, the documents and the app's own data. */
const DRIVE = { kind: "host", rootId: "drive:D" } as const;

const disk = <A>(run: () => Promise<A>) => Effect.promise(run);
const exists = (path: string) =>
  disk(() =>
    NodeFSP.lstat(path).then(
      () => true,
      () => false,
    ),
  );

const setup = Effect.fn("setup")(function* (
  authorized: ReadonlyArray<string> = [],
  dependencies: JocaFicheiros.JocaFicheirosDependencies = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const base = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "joca-files-" }));
  const at = (...parts: ReadonlyArray<string>) => NodePath.join(base, ...parts);
  yield* disk(() =>
    Promise.all(
      ["project/.git", "documents", "outside", "app/state/secrets"].map((path) =>
        NodeFSP.mkdir(at(path), { recursive: true }),
      ),
    ),
  );
  yield* disk(() => NodeFSP.writeFile(at("outside", "secret.txt"), "secret"));
  yield* disk(() => NodeFSP.writeFile(at("app", "state", "secrets", "token"), "secret"));

  const project: JocaFileRootRef = { kind: "project", cwd: at("project") };
  const files = yield* JocaFicheiros.makeWithOptions({
    ...dependencies,
    initialAuthorizedHostRoots: authorized,
    hostRootsOverride: [
      {
        id: DOCUMENTS.rootId,
        kind: "place",
        placeId: "documents",
        label: "Documents",
        realPath: at("documents"),
        displayPath: at("documents"),
        readOnly: false,
      },
      {
        id: DRIVE.rootId,
        kind: "drive",
        label: "D:",
        realPath: base,
        displayPath: base,
        readOnly: false,
      },
    ],
  }).pipe(
    Effect.provideService(ServerConfig.ServerConfig, {
      stateDir: at("app", "state"),
      secretsDir: at("app", "state", "secrets"),
      attachmentsDir: at("app", "state", "attachments"),
      browserArtifactsDir: at("app", "state", "browser-artifacts"),
    } as ServerConfig.ServerConfig["Service"]),
    Effect.provideService(KnownWorkspaces.KnownWorkspaces, {
      contains: (path) => Effect.succeed(isWithinCanonicalRoot(at("project"), path, platform)),
      assertContains: (cwd) =>
        isWithinCanonicalRoot(at("project"), cwd, platform)
          ? Effect.void
          : Effect.fail(new KnownWorkspaces.UnknownWorkspaceError({ cwd })),
    }),
  );
  let request = 0;
  const change = (
    input: Omit<JocaFilesChangeInput, "rootRef" | "requestId">,
    options: JocaFicheiros.JocaFilesCallOptions = human,
  ) =>
    files.change(
      { ...input, rootRef: input.sourceRef.rootRef, requestId: `request-${request++}` },
      options,
    );
  const refusal = <A, E extends { readonly reason: string }, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.flip,
      Effect.map((error) => error.reason),
    );
  const link = (target: string, path: string) =>
    disk(() => NodeFSP.symlink(target, path, platform === "win32" ? "junction" : "dir"));
  return { at, change, files, link, platform, project, refusal };
});

it("keeps sibling names, letter case and drive roots apart when comparing folders", () => {
  expect(isWithinCanonicalRoot("C:\\Users\\Dev", "c:\\users\\dev\\docs", "win32")).toBe(true);
  expect(isWithinCanonicalRoot("C:\\Users\\Dev", "C:\\Users\\Developer", "win32")).toBe(false);
  expect(isWithinCanonicalRoot("C:\\", "c:\\Windows", "win32")).toBe(true);
  expect(isWithinCanonicalRoot("/home/dev", "/home/developer", "linux")).toBe(false);
  expect(isWithinCanonicalRoot("/home/Dev", "/home/dev/docs", "linux")).toBe(false);
});

it.effect("refuses names Windows would change or that reach git's own files", () =>
  Effect.gen(function* () {
    for (const name of ["CON.txt", "report.", "a:b", "GIT~1", ".git", "a/b", ".."]) {
      yield* Effect.flip(validateEntryName(name, "win32", "createFile"));
    }
    const accented = "Relatório final (2026) — cópia.pdf";
    expect(yield* validateEntryName(accented, "win32", "createFile")).toBe(accented);
  }),
);

it.layer(
  Layer.mergeAll(
    NodeServices.layer,
    SecureRandom.layerWebCrypto,
    ProcessRunner.layer.pipe(Layer.provide(NodeServices.layer)),
  ),
)("JocaFicheiros", (it) => {
  it.effect("stays inside the project through dots, absolute paths and folder links", () =>
    Effect.gen(function* () {
      const { at, change, files, link, project, refusal } = yield* setup();
      yield* link(at("outside"), at("project", "shortcut"));

      for (const path of ["..", "../outside", "a/../../outside", at("outside"), "shortcut"]) {
        const reason = yield* refusal(files.listDirectory({ rootRef: project, path }, human));
        expect([path, reason]).toEqual([path, "path-escape"]);
      }
      const write = change({
        operation: "createFile",
        sourceRef: { rootRef: project, path: "shortcut" },
        newName: "planted.txt",
      });
      expect(yield* refusal(write)).toBe("path-escape");
      expect(yield* exists(at("outside", "planted.txt"))).toBe(false);

      const listed = yield* files.listDirectory({ rootRef: project, path: "" }, human);
      expect(listed.entries.find((entry) => entry.name === "shortcut")?.symlinkTargetKind).toBe(
        "outside",
      );
    }),
  );

  it.effect("opens folders outside the project only to people, after they allow each one", () =>
    Effect.gen(function* () {
      const { files, refusal } = yield* setup();
      const list = (options?: JocaFicheiros.JocaFilesCallOptions) =>
        files.listDirectory({ rootRef: DOCUMENTS, path: "" }, options);
      expect(yield* refusal(list(human))).toBe("unauthorized-root");

      const allow = { rootId: DOCUMENTS.rootId, authorized: true };
      expect(yield* refusal(files.authorizeRoot(allow, { callerKind: "agent" }))).toBe(
        "unauthorized-root",
      );
      yield* files.authorizeRoot(allow, human);
      expect((yield* list(human)).rootLabel).toBe("Documents");
      for (const options of [
        { callerKind: "agent" } as const,
        { callerKind: "restricted" } as const,
        undefined,
      ]) {
        expect(yield* refusal(list(options))).toBe("unauthorized-root");
      }

      yield* files.authorizeRoot({ ...allow, authorized: false }, human);
      expect(yield* refusal(list(human))).toBe("unauthorized-root");
    }),
  );

  it.effect("never reads, copies, moves or writes the app's own data", () =>
    Effect.gen(function* () {
      const { at, change, files, project, refusal } = yield* setup([DRIVE.rootId]);
      yield* disk(() => NodeFSP.writeFile(at("project", "roots.json"), "{}"));

      yield* refusal(files.listDirectory({ rootRef: DRIVE, path: "app/state/secrets" }, human));
      const destinationRef = { rootRef: project, path: "" };
      for (const path of ["app/state", "app"]) {
        for (const operation of ["copy", "move"] as const) {
          yield* refusal(
            change({ operation, sourceRef: { rootRef: DRIVE, path }, destinationRef }),
          );
        }
        // Without `confirm`, so a broken guard cannot reach the real Recycle Bin.
        const trash = change({ operation: "trash", sourceRef: { rootRef: DRIVE, path } });
        expect(yield* refusal(trash)).toBe("app-data");
      }
      yield* refusal(
        change({
          operation: "copy",
          sourceRef: { rootRef: project, path: "roots.json" },
          destinationRef: { rootRef: DRIVE, path: "app/state" },
        }),
      );
      expect(yield* exists(at("app", "state", "secrets", "token"))).toBe(true);
      expect(yield* exists(at("project", "app"))).toBe(false);
      expect(yield* exists(at("app", "state", "roots.json"))).toBe(false);
    }),
  );

  it.effect("does not change git's own files, even through a folder link", () =>
    Effect.gen(function* () {
      const { at, change, link, project, refusal } = yield* setup();
      yield* link(at("project", ".git"), at("project", "plain"));
      for (const path of [".git", "plain"]) {
        yield* refusal(
          change({
            operation: "createFile",
            sourceRef: { rootRef: project, path },
            newName: "hook",
          }),
        );
      }
      expect(yield* exists(at("project", ".git", "hook"))).toBe(false);
    }),
  );

  it.effect("keeps both files when a new name is taken, and allows a change of case", () =>
    Effect.gen(function* () {
      const { at, change, files, platform, project, refusal } = yield* setup();
      const folder = "Pasta com espaços é ç ã";
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", folder));
        await NodeFSP.writeFile(at("project", folder, "existente.txt"), "old");
        await NodeFSP.writeFile(at("project", folder, "Relatório 2026.txt"), "report");
      });
      const rename = (from: string, newName: string) =>
        change({
          operation: "rename",
          sourceRef: { rootRef: project, path: `${folder}/${from}` },
          newName,
        });
      const taken = platform === "win32" ? "EXISTENTE.TXT" : "existente.txt";
      expect(yield* refusal(rename("Relatório 2026.txt", taken))).toBe("conflict");
      yield* rename("existente.txt", "Existente.txt");

      const read = (name: string) =>
        disk(() => NodeFSP.readFile(at("project", folder, name), "utf8"));
      expect(yield* read("Existente.txt")).toBe("old");
      expect(yield* read("Relatório 2026.txt")).toBe("report");
      const found = yield* files.listDirectory(
        { rootRef: project, path: folder, filter: "relatorio" },
        human,
      );
      expect(found.entries.map((entry) => entry.name)).toEqual(["Relatório 2026.txt"]);
    }),
  );

  it.effect("two copies at once get different names", () =>
    Effect.gen(function* () {
      const { at, change, project } = yield* setup();
      yield* disk(() => NodeFSP.writeFile(at("project", "a.txt"), "a"));
      const copy = change({
        operation: "copy",
        sourceRef: { rootRef: project, path: "a.txt" },
        destinationRef: { rootRef: project, path: "" },
        conflictPolicy: "autoRename",
      });
      const results = yield* Effect.all([copy, copy, copy], { concurrency: "unbounded" });
      expect(new Set(results.map((result) => result.destinationPath)).size).toBe(3);
      const names = yield* disk(() => NodeFSP.readdir(at("project")));
      expect(names.filter((name) => name.endsWith(".txt"))).toHaveLength(4);
      const named = yield* change({
        operation: "copy",
        sourceRef: { rootRef: project, path: "a.txt" },
        destinationRef: { rootRef: project, path: "" },
        conflictPolicy: "autoRename",
        copyWord: "cópia",
      });
      expect(named.destinationPath).toBe("a (cópia).txt");
    }),
  );

  it.effect("copies a file whose name is almost as long as the disk allows", () =>
    Effect.gen(function* () {
      const { at, change, project } = yield* setup();
      for (const [name, expected] of [
        [`${"a".repeat(248)}.txt`, /^a+ \(cópia\)\.txt$/],
        [`1. ${"a".repeat(248)}`, /^1\. a+ \(cópia\)$/],
      ] as const) {
        yield* disk(() => NodeFSP.writeFile(at("project", name), "a"));
        const copied = yield* change({
          operation: "copy",
          sourceRef: { rootRef: project, path: name },
          destinationRef: { rootRef: project, path: "" },
          conflictPolicy: "autoRename",
          copyWord: "cópia",
        });
        expect(copied.destinationPath).toMatch(expected);
        expect(yield* disk(() => NodeFSP.readdir(at("project")))).toContain(copied.destinationPath);
      }
    }),
  );

  it.effect("moves a whole folder to another drive, and leaves it when it cannot", () =>
    Effect.gen(function* () {
      const { at, change, link, project, refusal } = yield* setup([DOCUMENTS.rootId]);
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "album", "sub"), { recursive: true });
        await NodeFSP.writeFile(at("project", "album", "sub", "data.txt"), "data");
        for (const path of ["album/sub/data.txt", "album/sub", "album"]) {
          await NodeFSP.utimes(at("project", path), 1_000_000_000, 1_000_000_000);
        }
      });
      const move = change(
        {
          operation: "move",
          sourceRef: { rootRef: project, path: "album" },
          destinationRef: { rootRef: DOCUMENTS, path: "" },
        },
        { ...human, forceCrossDeviceMove: true },
      );
      expect((yield* move).crossDeviceMove).toBe(true);
      expect(yield* exists(at("project", "album"))).toBe(false);
      expect(
        yield* disk(() => NodeFSP.readFile(at("documents", "album", "sub", "data.txt"), "utf8")),
      ).toBe("data");
      for (const path of ["album/sub/data.txt", "album/sub", "album"]) {
        const { mtimeMs } = yield* disk(() => NodeFSP.stat(at("documents", path)));
        expect([path, mtimeMs]).toEqual([path, 1_000_000_000_000]);
      }

      yield* disk(() => NodeFSP.mkdir(at("project", "album")));
      yield* link(at("outside"), at("project", "album", "shortcut"));
      expect(yield* refusal(move)).toBe("conflict");
      yield* disk(() => NodeFSP.rename(at("documents", "album"), at("documents", "first")));
      yield* refusal(move);
      expect(yield* exists(at("project", "album", "shortcut"))).toBe(true);
      expect(yield* disk(() => NodeFSP.readdir(at("documents")))).toEqual(["first"]);
    }),
  );

  it.effect("asks before moving anything to the Recycle Bin", () =>
    Effect.gen(function* () {
      const { at, change, project, refusal } = yield* setup();
      yield* disk(() => NodeFSP.writeFile(at("project", "keep.txt"), "keep"));
      const trash = change({
        operation: "trash",
        sourceRef: { rootRef: project, path: "keep.txt" },
      });
      expect(yield* refusal(trash)).toBe("confirmation-required");
      expect(yield* exists(at("project", "keep.txt"))).toBe(true);
    }),
  );

  it.effect("pages through a folder without gaps or repeats", () =>
    Effect.gen(function* () {
      const { at, files, project } = yield* setup();
      const names = Array.from({ length: 25 }, (_, index) => `file-${index}.txt`);
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "many"));
        await Promise.all(names.map((name) => NodeFSP.writeFile(at("project", "many", name), "")));
      });
      const seen: Array<string> = [];
      for (const offset of [0, 10, 20]) {
        const page = yield* files.listDirectory(
          { rootRef: project, path: "many", offset, limit: 10 },
          human,
        );
        expect([page.totalCount, page.hasMore]).toEqual([25, offset < 20]);
        seen.push(...page.entries.map((entry) => entry.name));
      }
      expect(seen).toEqual(names);
    }),
  );

  it.effect("shows the app's own folder closed, attachments and thumbnails included", () =>
    Effect.gen(function* () {
      const { at, files, refusal } = yield* setup([DRIVE.rootId]);
      yield* disk(async () => {
        await NodeFSP.mkdir(at("app", "state", "attachments"));
        await NodeFSP.writeFile(at("app", "state", "attachments", "photo.svg"), "<svg/>");
      });
      const listed = yield* files.listDirectory({ rootRef: DRIVE, path: "app" }, human);
      expect(listed.entries.map(({ name, appData }) => [name, appData])).toEqual([["state", true]]);
      for (const path of ["app/state", "app/state/attachments"]) {
        expect(yield* refusal(files.listDirectory({ rootRef: DRIVE, path }, human))).toBe(
          "app-data",
        );
      }
      const thumbnail = files.getThumbnail(
        { rootRef: DRIVE, path: "app/state/attachments/photo.svg" },
        human,
      );
      expect(yield* refusal(thumbnail)).toBe("app-data");
    }),
  );

  it.effect("tells a session that cannot change settings only about the project", () =>
    Effect.gen(function* () {
      const { at, files } = yield* setup([DOCUMENTS.rootId]);
      const kindsFor = Effect.fn(function* (scopes: Parameters<typeof rpc.handlers>[0]) {
        const handlers = yield* rpc
          .handlers(scopes)
          .pipe(Effect.provideService(JocaFicheiros.JocaFicheiros, files));
        const { roots } = yield* handlers[WS_METHODS.jocaFilesRoots]({ projectCwd: at("project") });
        return roots.map((root) => root.kind);
      });
      expect(yield* kindsFor([AuthFilesystemReadScope])).toEqual(["project"]);
      expect(yield* kindsFor([AuthFilesystemReadScope, AuthSettingsWriteScope])).toContain("place");
    }),
  );

  it.effect("never lets ffmpeg follow a playlist to a file outside the project", (context) =>
    Effect.gen(function* () {
      const { at, files, link, project } = yield* setup();
      const runner = yield* ProcessRunner.ProcessRunner;
      const make = (...output: ReadonlyArray<string>) =>
        runner
          .run({
            command: "ffmpeg",
            args: ["-f", "lavfi", "-i", "testsrc=s=64x64:d=2", ...output],
          })
          .pipe(
            Effect.map((result) => result.code === 0),
            Effect.orElseSucceed(() => false),
          );
      if (!(yield* make("-frames:v", "1", at("outside", "secret.png")))) context.skip();
      yield* make("-c:v", "mpeg4", at("project", "real.mp4"));
      yield* link(at("outside"), at("project", "linkout"));
      yield* disk(() =>
        NodeFSP.writeFile(
          at("project", "playlist.mp4"),
          "ffconcat version 1.0\nfile linkout/secret.png\n",
        ),
      );
      const kindOf = (path: string) =>
        files
          .getThumbnail({ rootRef: project, path }, human)
          .pipe(Effect.map((result) => result.kind));
      expect(yield* kindOf("real.mp4")).toBe("data-url");
      expect(yield* kindOf("playlist.mp4")).toBe("unsupported");
    }),
  );

  it.effect("lists by name when a folder is too big to sort by date in time", () =>
    Effect.gen(function* () {
      const { at, files, project } = yield* setup([], { sortTimeout: Duration.zero });
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "big"));
        await Promise.all(
          ["b.txt", "c.md", "a.txt"].map((name) =>
            NodeFSP.writeFile(at("project", "big", name), ""),
          ),
        );
      });
      const list = Effect.fn(function* (sortBy: "modifiedAt" | "kind") {
        const { entries, sortedBy } = yield* files.listDirectory(
          { rootRef: project, path: "big", sortBy },
          human,
        );
        return [sortedBy, ...entries.map((entry) => entry.name)];
      });
      expect(yield* list("modifiedAt")).toEqual(["name", "a.txt", "b.txt", "c.md"]);
      expect(yield* list("kind")).toEqual([undefined, "c.md", "a.txt", "b.txt"]);
    }),
  );

  it.effect("keeps a file that took the name after it was checked", () =>
    Effect.gen(function* () {
      const { at, change, project, refusal } = yield* setup();
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "folder"));
        await NodeFSP.writeFile(at("project", "mine.txt"), "mine");
      });
      const sourceRef = { rootRef: project, path: "mine.txt" };
      const destinationRef = { rootRef: project, path: "folder" };
      const attempts = [
        {
          target: at("project", "taken.txt"),
          input: { operation: "rename", newName: "taken.txt" },
        },
        {
          target: at("project", "folder", "mine.txt"),
          input: { operation: "move", destinationRef },
        },
        {
          target: at("project", "folder", "copy.txt"),
          input: { operation: "copy", destinationRef, newName: "copy.txt" },
        },
      ] as const;
      for (const { target, input } of attempts) {
        const beforeWrite = () => NodeFSP.writeFile(target, "theirs");
        const refused = refusal(change({ sourceRef, ...input }, { ...human, beforeWrite }));
        expect([input.operation, yield* refused]).toEqual([input.operation, "conflict"]);
        expect(yield* disk(() => NodeFSP.readFile(target, "utf8"))).toBe("theirs");
      }
      expect(yield* disk(() => NodeFSP.readFile(at("project", "mine.txt"), "utf8"))).toBe("mine");
    }),
  );

  it.effect("does not write through a folder swapped for a link after it was checked", () =>
    Effect.gen(function* () {
      const { at, change, platform, project, refusal } = yield* setup();
      yield* disk(() => NodeFSP.mkdir(at("project", "folder")));
      const beforeWrite = async () => {
        await NodeFSP.rmdir(at("project", "folder"));
        await NodeFSP.symlink(
          at("outside"),
          at("project", "folder"),
          platform === "win32" ? "junction" : "dir",
        );
      };
      const create = change(
        {
          operation: "createFile",
          sourceRef: { rootRef: project, path: "folder" },
          newName: "planted.txt",
        },
        { ...human, beforeWrite },
      );
      expect(yield* refusal(create)).toBe("path-escape");
      expect(yield* exists(at("outside", "planted.txt"))).toBe(false);
    }),
  );

  it.effect(
    "keeps the original whole when a program holds a file while changing drives",
    (context) =>
      Effect.gen(function* () {
        const { at, change, platform, project, refusal } = yield* setup([DOCUMENTS.rootId]);
        // Only Windows refuses to move a folder with an open file.
        if (platform !== "win32") context.skip();
        const names = ["a.txt", "held.txt", "z.txt"];
        yield* disk(async () => {
          await NodeFSP.mkdir(at("project", "album"));
          for (const name of names) await NodeFSP.writeFile(at("project", "album", name), name);
        });
        const held = yield* Effect.acquireRelease(
          disk(() => NodeFSP.open(at("project", "album", "held.txt"), "r")),
          (file) => disk(() => file.close()),
        );
        expect(held.fd).toBeGreaterThan(0);
        const move = change(
          {
            operation: "move",
            sourceRef: { rootRef: project, path: "album" },
            destinationRef: { rootRef: DOCUMENTS, path: "" },
          },
          { ...human, forceCrossDeviceMove: true },
        );
        expect(yield* refusal(move)).toBe("source-kept");
        for (const folder of [at("project", "album"), at("documents", "album")]) {
          expect(yield* disk(() => NodeFSP.readdir(folder))).toEqual(names);
        }
      }),
  );

  it.effect("keeps what changed while a folder was being copied to another drive", () =>
    Effect.gen(function* () {
      const { at, change, project } = yield* setup([DOCUMENTS.rootId]);
      const album = at("project", "album");
      const changes = {
        edited: () => NodeFSP.writeFile(NodePath.join(album, "a.txt"), "new"),
        added: () => NodeFSP.writeFile(NodePath.join(album, "sub", "b.txt"), "new"),
      };
      for (const [name, edit] of Object.entries(changes)) {
        yield* disk(async () => {
          await NodeFSP.mkdir(NodePath.join(album, "sub"), { recursive: true });
          await NodeFSP.writeFile(NodePath.join(album, "a.txt"), "old");
          await NodeFSP.utimes(NodePath.join(album, "a.txt"), 0, 0);
        });
        const error = yield* Effect.flip(
          change(
            {
              operation: "move",
              sourceRef: { rootRef: project, path: "album" },
              destinationRef: { rootRef: DOCUMENTS, path: "" },
              newName: name,
            },
            {
              ...human,
              forceCrossDeviceMove: true,
              // Once the copy is whole, and before it gets its name.
              beforeWrite: async () => {
                const inside = await NodeFSP.readdir(at("documents"));
                if (inside.some((item) => item.startsWith(".copying-"))) await edit();
              },
            },
          ),
        );
        const copy = `${name} (older copy)`;
        expect(error).toMatchObject({
          reason: "source-changed",
          kept: { original: album, copy: at("documents", copy) },
        });
        expect(yield* disk(() => NodeFSP.readdir(at("project")))).toEqual([".git", "album"]);
        const read = (path: string) => disk(() => NodeFSP.readFile(path, "utf8"));
        const edited = name === "edited" ? ["a.txt"] : ["sub", "b.txt"];
        expect(yield* read(NodePath.join(album, ...edited))).toBe("new");
        expect(yield* read(at("documents", copy, "a.txt"))).toBe("old");
        yield* disk(() => NodeFSP.rm(album, { recursive: true }));
      }
    }),
  );

  it.effect("says when only part of the original could be removed", (context) =>
    Effect.gen(function* () {
      const { at, change, platform, project, refusal } = yield* setup([DOCUMENTS.rootId]);
      if (platform === "win32" || process.getuid?.() === 0) context.skip();
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "album", "locked"), { recursive: true });
        await NodeFSP.writeFile(at("project", "album", "a.txt"), "a");
        await NodeFSP.writeFile(at("project", "album", "locked", "b.txt"), "b");
        await NodeFSP.writeFile(at("project", "album", "z.txt"), "z");
      });
      const lock = (mode: number) =>
        disk(() =>
          Promise.all(
            ["project", "documents"].map((root) =>
              NodeFSP.chmod(at(root, "album", "locked"), mode).catch(() => undefined),
            ),
          ),
        );
      yield* Effect.acquireRelease(
        disk(() => NodeFSP.chmod(at("project", "album", "locked"), 0o555)),
        () => lock(0o755),
      );
      const move = change(
        {
          operation: "move",
          sourceRef: { rootRef: project, path: "album" },
          destinationRef: { rootRef: DOCUMENTS, path: "" },
        },
        { ...human, forceCrossDeviceMove: true },
      );
      expect(yield* refusal(move)).toBe("source-incomplete");
      expect(yield* disk(() => NodeFSP.readFile(at("documents", "album", "a.txt"), "utf8"))).toBe(
        "a",
      );
    }),
  );

  it.effect("keeps a private folder private when copying it", (context) =>
    Effect.gen(function* () {
      const { at, change, platform, project } = yield* setup([DOCUMENTS.rootId]);
      // Windows has no such permissions on folders.
      if (platform === "win32") context.skip();
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "private"));
        await NodeFSP.chmod(at("project", "private"), 0o700);
      });
      yield* change(
        {
          operation: "copy",
          sourceRef: { rootRef: project, path: "private" },
          destinationRef: { rootRef: DOCUMENTS, path: "" },
        },
        human,
      );
      const copy = yield* disk(() => NodeFSP.stat(at("documents", "private")));
      expect(copy.mode & 0o777).toBe(0o700);
    }),
  );

  it.effect("says it could not finish when the destination cannot be looked into", (context) =>
    Effect.gen(function* () {
      const { at, change, platform, project, refusal } = yield* setup([DOCUMENTS.rootId]);
      if (platform === "win32" || process.getuid?.() === 0) context.skip();
      yield* disk(async () => {
        await NodeFSP.mkdir(at("documents", "closed"));
        await NodeFSP.writeFile(at("project", "a.txt"), "a");
      });
      const lock = (mode: number) => disk(() => NodeFSP.chmod(at("documents", "closed"), mode));
      yield* Effect.acquireRelease(lock(0o600), () => lock(0o755));
      const copy = change(
        {
          operation: "copy",
          sourceRef: { rootRef: project, path: "a.txt" },
          destinationRef: { rootRef: DOCUMENTS, path: "closed" },
        },
        human,
      );
      expect(yield* refusal(copy)).toBe("io");
    }),
  );

  it.effect("says when the original stays for lack of permission", (context) =>
    Effect.gen(function* () {
      const { at, change, platform, project, refusal } = yield* setup([DOCUMENTS.rootId]);
      if (platform === "win32" || process.getuid?.() === 0) context.skip();
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "locked"));
        await NodeFSP.writeFile(at("project", "locked", "a.txt"), "a");
      });
      const lock = (mode: number) => disk(() => NodeFSP.chmod(at("project", "locked"), mode));
      yield* Effect.acquireRelease(lock(0o555), () => lock(0o755));
      const move = change(
        {
          operation: "move",
          sourceRef: { rootRef: project, path: "locked/a.txt" },
          destinationRef: { rootRef: DOCUMENTS, path: "" },
        },
        { ...human, forceCrossDeviceMove: true },
      );
      expect(yield* refusal(move)).toBe("source-denied");
      for (const path of [at("project", "locked", "a.txt"), at("documents", "a.txt")]) {
        expect(yield* disk(() => NodeFSP.readFile(path, "utf8"))).toBe("a");
      }
    }),
  );

  it.effect("changes the file whose name has a backslash, not one in a folder", (context) =>
    Effect.gen(function* () {
      const { at, change, platform, project } = yield* setup();
      if (platform === "win32") context.skip();
      yield* disk(async () => {
        await NodeFSP.mkdir(at("project", "docs"));
        await NodeFSP.writeFile(at("project", "docs", "note.txt"), "mine");
        await NodeFSP.writeFile(at("project", "docs\\note.txt"), "odd");
        await NodeFSP.writeFile(at("project", "\\note.txt"), "odd");
      });
      for (const [path, newName] of [
        ["docs\\note.txt", "first.txt"],
        ["\\note.txt", "second.txt"],
      ] as const) {
        yield* change({ operation: "rename", sourceRef: { rootRef: project, path }, newName });
        expect(yield* disk(() => NodeFSP.readFile(at("project", newName), "utf8"))).toBe("odd");
      }
      expect(yield* disk(() => NodeFSP.readFile(at("project", "docs", "note.txt"), "utf8"))).toBe(
        "mine",
      );
    }),
  );

  it.effect("says that a name is too long", () =>
    Effect.gen(function* () {
      const { at, change, project, refusal } = yield* setup();
      yield* disk(() => NodeFSP.writeFile(at("project", "a.txt"), "a"));
      const sourceRef = { rootRef: project, path: "a.txt" };
      const rename = change({ operation: "rename", sourceRef, newName: "x".repeat(300) });
      expect(yield* refusal(rename)).toBe("name-too-long");
      expect(yield* exists(at("project", "a.txt"))).toBe(true);
    }),
  );

  it.effect("never takes a copy still running for an old leftover", () =>
    Effect.gen(function* () {
      const { at, change, project } = yield* setup();
      yield* disk(() => NodeFSP.writeFile(at("project", "file.txt"), "whole"));
      const copyAs = (newName: string, beforeWrite?: () => Promise<void>) =>
        change(
          {
            operation: "copy",
            newName,
            sourceRef: { rootRef: project, path: "file.txt" },
            destinationRef: { rootRef: project, path: "" },
          },
          { ...human, ...(beforeWrite ? { beforeWrite } : {}) },
        );
      const started = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const first = yield* copyAs("first.txt", async () => {
        const inside = await NodeFSP.readdir(at("project"));
        const staging = inside.find((name) => name.startsWith(".copying-"));
        if (staging === undefined) return;
        await NodeFSP.utimes(at("project", staging), 0, 0);
        started.resolve();
        await finish.promise;
      }).pipe(Effect.forkChild);
      yield* disk(() => started.promise);
      yield* TestClock.setTime(2 * 24 * 60 * 60 * 1000);
      yield* copyAs("second.txt");
      finish.resolve();
      yield* Fiber.join(first);
      expect(yield* disk(() => NodeFSP.readFile(at("project", "first.txt"), "utf8"))).toBe("whole");
    }),
  );

  it.effect("clears what an interrupted copy left behind, and nothing newer", () =>
    Effect.gen(function* () {
      const TWO_DAYS = 2 * 24 * 60 * 60 * 1000;
      const { at, change, project } = yield* setup();
      yield* disk(async () => {
        await NodeFSP.writeFile(at("project", "file.txt"), "");
        for (const name of [".copying-old123", ".copying-new123"]) {
          await NodeFSP.mkdir(at("project", name, "item"), { recursive: true });
        }
        await NodeFSP.utimes(at("project", ".copying-old123"), 0, 0);
        await NodeFSP.utimes(at("project", ".copying-new123"), TWO_DAYS / 1000, TWO_DAYS / 1000);
      });
      yield* TestClock.setTime(TWO_DAYS);
      yield* change({
        operation: "copy",
        conflictPolicy: "autoRename",
        sourceRef: { rootRef: project, path: "file.txt" },
        destinationRef: { rootRef: project, path: "" },
      });
      const left = yield* disk(() => NodeFSP.readdir(at("project")));
      expect(left.filter((name) => name.startsWith(".copying-"))).toEqual([".copying-new123"]);
    }),
  );

  it.effect("says why macOS did not take an item, and leaves it", (context) =>
    Effect.gen(function* () {
      const { at, platform } = yield* setup();
      if (platform !== "darwin") context.skip();
      const runner = yield* ProcessRunner.ProcessRunner;
      // Without pipes: the helper `hdiutil` leaves behind would hold them open for ten seconds.
      const run = (command: string, ...args: ReadonlyArray<string>) =>
        Effect.sync(() => NodeChildProcess.execFileSync(command, args, { stdio: "ignore" }));
      yield* disk(() => NodeFSP.writeFile(at("project", "locked.txt"), "keep"));
      yield* Effect.acquireRelease(run("chflags", "uchg", at("project", "locked.txt")), () =>
        run("chflags", "nouchg", at("project", "locked.txt")),
      );
      yield* run("hdiutil", "makehybrid", "-quiet", "-hfs", "-o", at("disk.dmg"), at("project"));
      const attach = ["attach", "-quiet", "-readonly", "-nobrowse", "-noverify", "-mountpoint"];
      yield* Effect.acquireRelease(run("hdiutil", ...attach, at("mounted"), at("disk.dmg")), () =>
        run("hdiutil", "detach", "-quiet", "-force", at("mounted")),
      );
      const moveToOsTrash = makeMoveToOsTrash(runner);
      for (const [path, reason] of [
        [at("project", "locked.txt"), "trash-denied"],
        [at("project", "missing.txt"), "not-found"],
        [at("mounted", "locked.txt"), "trash-unsupported"],
      ] as const) {
        const error = yield* Effect.flip(moveToOsTrash({ absolutePath: path, displayPath: path }));
        expect([path, error.reason]).toEqual([path, reason]);
      }
      expect(yield* exists(at("project", "locked.txt"))).toBe(true);
      expect(yield* exists(at("mounted", "locked.txt"))).toBe(true);
    }),
  );

  it.effect("deletes nothing on a disk whose Recycle Bin refuses the file", (context) =>
    Effect.gen(function* () {
      const { at, platform } = yield* setup();
      const file = at("project", "network.txt");
      yield* disk(() => NodeFSP.writeFile(file, "keep"));
      const share = `\\\\localhost\\${file[0]}$${file.slice(2)}`;
      if (platform !== "win32" || !(yield* exists(share))) context.skip();
      const moveToOsTrash = makeMoveToOsTrash(yield* ProcessRunner.ProcessRunner);
      const error = yield* Effect.flip(
        moveToOsTrash({ absolutePath: share, displayPath: "network.txt" }),
      );
      expect(error.reason).toBe("trash-unsupported");
      expect(yield* exists(file)).toBe(true);
    }),
  );
});
