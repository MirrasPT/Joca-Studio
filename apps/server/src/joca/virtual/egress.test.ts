// The one way out of an assistant's screen: what it refuses, and what the assistant is told of it.
// Skipped on a machine without Python.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Runs the computer's own Python program.
import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const python = ["python3", "python"].find(
  (name) => NodeChildProcess.spawnSync(name, ["-c", "import sys"]).status === 0,
);
const here = (name: string) => NodeURL.fileURLToPath(new URL(name, import.meta.url));

const NAME =
  "this site's name was not found. Check the spelling; this network may also not know it";
const PRIVATE =
  "this address is private (this computer or the local network) and stays closed: your screen only opens the public internet. Do not try another way in";
const SILENT = "the site did not answer. It may be down: try again later";
const CODE = "net::ERR_SOCKS_CONNECTION_FAILED";

describe.skipIf(!python)("the way out of an assistant's screen", () => {
  it("says why a site did not open, and never dials a private address", () => {
    const done = NodeChildProcess.spawnSync(
      python!,
      [here("./egressProbe.py"), here("./egress.raw.py")],
      { encoding: "utf8" },
    );
    expect(done.stderr).toBe("");
    expect(JSON.parse(done.stdout)).toEqual({
      said: {
        "router.test": [2, PRIVATE],
        "mixed.test": [2, PRIVATE],
        "own.test": [2, PRIVATE],
        "127.0.0.1": [2, PRIVATE],
        "::1": [2, PRIVATE],
        "169.254.169.254": [2, PRIVATE],
        "10.0.0.5": [2, PRIVATE],
        "nowhere.test": [4, NAME],
        "lost.test": [4, SILENT],
        "down.test": [4, SILENT],
        "blocked.test": [2, SILENT],
        "after a redirect": PRIVATE,
        "after a redirect, two reasons": CODE,
        "a site nobody asked for": CODE,
        "another error": "net::ERR_CERT_DATE_INVALID",
      },
      dialled: ["1.1.1.1", "9.9.9.9", "1.1.1.1"],
    });
  });
});
