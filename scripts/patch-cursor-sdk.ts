// oxlint-disable effecttsgo/node-builtin-import -- runs as a postinstall script, so only Node built-ins.
// Our changes to @cursor/sdk, applied after install. The package is "All rights reserved", so git
// only keeps the code we insert and where it goes (sdkPatch.json), never a line of theirs.
// They: offer background shells and startup phases to host hooks, keep parent rule files, clone
// marketplace plugins sparsely, resume runs saved before 1.5.4 and refresh the model list on a miss.
//
// After an SDK upgrade, unpack the new package twice, edit one copy and run
// `node scripts/patch-cursor-sdk.ts --record <original> <edited>`.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { patchCursorSdk } from "../packages/provider-cursor/src/server/sdkPatch.ts";

interface SdkChanges {
  readonly version: string;
  readonly files: Record<
    string,
    {
      readonly from: string;
      readonly to: string;
      readonly insert: ReadonlyArray<readonly [offset: number, text: string]>;
    }
  >;
}

const CHANGES_PATH = NodePath.join(
  import.meta.dirname,
  "../packages/provider-cursor/src/server/sdkPatch.json",
);
const sha256 = (data: string) => NodeCrypto.hash("sha256", data);

// One token per line, so git finds the inserted pieces inside the SDK's very long minified lines.
function insertions(original: string, edited: string, workDir: string): Array<[number, string]> {
  const tokens = (text: string) => text.match(/[\w$]+|[^\w$]/g) ?? [];
  const before = tokens(original);
  const after = tokens(edited);
  const write = (name: string, list: ReadonlyArray<string>) =>
    NodeFS.writeFileSync(
      NodePath.join(workDir, name),
      list.map((token) => `${JSON.stringify(token)}\n`).join(""),
    );
  write("before", before);
  write("after", after);
  const diff = NodeChildProcess.spawnSync(
    "git",
    ["diff", "--no-index", "--no-color", "-U0", "before", "after"],
    { cwd: workDir, encoding: "utf8", maxBuffer: 2 ** 28 },
  );
  if (diff.status !== 1) throw new Error(`git diff failed: ${diff.stderr}`);
  let offset = 0;
  let index = 0;
  return [...diff.stdout.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)].map(
    ([, line, removed = "1", newLine, added = "1"]) => {
      // With nothing removed, `line` is the token the insertion follows.
      if (removed !== "0") {
        throw new Error(`Only insertions can be recorded, but token ${line} of theirs changed.`);
      }
      while (index < Number(line)) offset += before[index++]!.length;
      const start = Number(newLine) - 1;
      return [offset, after.slice(start, start + Number(added)).join("")];
    },
  );
}

function record(originalDir: string, editedDir: string): void {
  const workDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "patch-cursor-sdk-"));
  const { version } = JSON.parse(
    NodeFS.readFileSync(NodePath.join(originalDir, "package.json"), "utf8"),
  ) as { version: string };
  const files: SdkChanges["files"] = {};
  const names = NodeFS.readdirSync(originalDir, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".js"))
    .map((name) => name.replaceAll("\\", "/"))
    .sort();
  for (const name of names) {
    const original = NodeFS.readFileSync(NodePath.join(originalDir, name), "utf8");
    const edited = NodeFS.readFileSync(NodePath.join(editedDir, name), "utf8");
    if (original === edited) continue;
    const insert = insertions(original, edited, workDir);
    files[name] = { from: sha256(original), to: sha256(edited), insert };
  }
  NodeFS.writeFileSync(CHANGES_PATH, `${JSON.stringify({ version, files }, null, 2)}\n`);
  NodeFS.rmSync(workDir, { recursive: true, force: true });
}

if (import.meta.main) {
  const [flag, originalDir, editedDir] = process.argv.slice(2);
  if (flag === "--record" && originalDir && editedDir) {
    record(originalDir, editedDir);
  } else {
    // A filtered install may leave out the packages that use the SDK.
    for (const project of ["packages/provider-cursor", "apps/server"]) {
      const projectDir = NodePath.join(import.meta.dirname, "..", project);
      if (NodeFS.existsSync(NodePath.join(projectDir, "node_modules/@cursor/sdk"))) {
        patchCursorSdk(projectDir);
      }
    }
  }
}
