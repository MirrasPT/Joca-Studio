import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Real folders and links to check against.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Paths of this system.
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";

import { nameShares, shareable, type ShareRules } from "./shares.ts";

describe("folders shared with the assistants' computer", () => {
  const top = NodeFS.realpathSync.native(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "shares-")),
  );
  const home = NodePath.join(top, "home");
  const folder = (...parts: Array<string>) => {
    const path = NodePath.join(home, ...parts);
    NodeFS.mkdirSync(path, { recursive: true });
    return path;
  };
  const app = folder("app");
  const work = folder("work");
  const keys = folder(".ssh");
  NodeFS.symlinkSync(keys, NodePath.join(work, "shortcut"), "junction");
  const rules = Effect.map(HostProcess.Platform, (platform): ShareRules => ({
    platform,
    home,
    appFolders: [app],
  }));

  it.effect("accepts an ordinary folder under a name of its own", () =>
    Effect.gen(function* () {
      const [first, second] = nameShares(
        [
          { path: work, writable: true },
          { path: folder("other", "work"), writable: false },
        ],
        yield* rules,
      );
      assert.deepEqual([first!.name, second!.name], ["work", "work 2"]);
    }),
  );

  it.effect("refuses whatever would show the disk, the home, the app or its keys", () =>
    Effect.gen(function* () {
      const refused = [
        NodePath.parse(top).root,
        top,
        home,
        app,
        keys,
        // Browser profiles, passwords and what programs keep for themselves.
        folder(".mozilla"),
        folder(".password-store"),
        folder(".local", "share"),
        // A link inside an ordinary folder that leads to the keys.
        NodePath.join(work, "shortcut"),
        NodePath.join(home, "missing"),
        "relative",
        "\\\\server\\share",
      ];
      const current = yield* rules;
      for (const path of refused) assert.isNull(shareable(path, current), path);
    }),
  );
});
