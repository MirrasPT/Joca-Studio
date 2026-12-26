#!/usr/bin/env node
// B3.10: the replay fixtures record the exact text the server sends the agent. After each
// T3 merge (or a re-recorded fixture), run this again so they carry the Joca Studio wording.
// Idempotent. Usage: node joca/identidade/fixtures.mjs [--check]
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const ROOT = NodeURL.fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = NodePath.join(ROOT, "apps/server/testkit/fixtures");

// Same phrases as packages/provider-core/src/server/{runtimeInstructions,orchestrationInstructions}.ts.
const REPLACEMENTS = [
  ["you are running in T3 Code through the ", "you are running in Joca Studio through the "],
  ["in T3 Code's files viewer.", "in Joca Studio's files viewer."],
  ["## T3 Code interaction mode: ", "## Joca Studio interaction mode: "],
  ["until T3 Code supplies a different", "until Joca Studio supplies a different"],
];

const files = (dir) =>
  NodeFS.readdirSync(dir).flatMap((name) => {
    const path = NodePath.join(dir, name);
    return NodeFS.statSync(path).isDirectory()
      ? files(path)
      : name.endsWith(".ndjson")
        ? [path]
        : [];
  });

const check = process.argv.includes("--check");
let changed = 0;
for (const path of files(FIXTURES)) {
  const before = NodeFS.readFileSync(path, "utf8");
  const after = REPLACEMENTS.reduce((text, [from, to]) => text.replaceAll(from, to), before);
  if (after === before) continue;
  changed += 1;
  if (check) console.log(path.slice(ROOT.length));
  else NodeFS.writeFileSync(path, after);
}
console.log(`${changed} fixture(s) ${check ? "still carry the T3 wording" : "updated"}.`);
process.exitCode = check && changed > 0 ? 1 : 0;
