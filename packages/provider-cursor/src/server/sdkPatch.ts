// oxlint-disable effecttsgo/node-builtin-import -- the postinstall script runs this too, so only Node built-ins.
// Our changes to @cursor/sdk, applied where it is installed or downloaded. The package is "All
// rights reserved", so sdkPatch.json only has the code we insert and where it goes, never a line
// of theirs. `scripts/patch-cursor-sdk.ts` says what the changes do and how to record new ones.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import changes from "./sdkPatch.json" with { type: "json" };

const sha256 = (data: string | Uint8Array) => NodeCrypto.hash("sha256", data);

/** Changes with the patch, so an SDK patched by another version of the app is told apart. */
export const cursorSdkPatchRevision = sha256(JSON.stringify(changes));

/** Patches the SDK installed in `projectDir/node_modules`; running it again changes nothing. */
export function patchCursorSdk(projectDir: string): void {
  const sdk = NodeFS.realpathSync(NodePath.join(projectDir, "node_modules/@cursor/sdk"));
  for (const [file, { from, to, insert }] of Object.entries(changes.files)) {
    const target = NodePath.join(sdk, file);
    const source = NodeFS.readFileSync(target);
    const hash = sha256(source);
    if (hash === to) continue;
    const text = source.toString("utf8");
    let result = "";
    let end = 0;
    for (const [offset, added] of insert as unknown as ReadonlyArray<readonly [number, string]>) {
      result += text.slice(end, offset) + added;
      end = offset;
    }
    result += text.slice(end);
    if (hash !== from || sha256(result) !== to) {
      throw new Error(
        `${target} is not the @cursor/sdk ${changes.version} file these changes were written for. If the changes are newer than this install, delete node_modules and install again; otherwise see scripts/patch-cursor-sdk.ts.`,
      );
    }
    // pnpm hard-links node_modules to its store: writing in place would change every checkout.
    NodeFS.writeFileSync(`${target}.${process.pid}`, result);
    NodeFS.renameSync(`${target}.${process.pid}`, target);
  }
}
