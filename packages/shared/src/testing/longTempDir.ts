// oxlint-disable effecttsgo/node-builtin-import -- runs once at test setup, outside any Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";

// Tests compare temp paths with what the code resolves: Windows runner temp paths use 8.3 names,
// and macOS keeps them behind a link (`/var` to `/private/var`).
try {
  const resolved = NodeFS.realpathSync.native(NodeOS.tmpdir());
  process.env.TMPDIR = resolved;
  process.env.TEMP = resolved;
  process.env.TMP = resolved;
} catch {}
