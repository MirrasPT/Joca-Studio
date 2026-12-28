// What a screen reads before a click has to be what the click reaches, which only a real browser
// can show. Skipped on a machine without Chrome or Python.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Runs the screen's own Python program.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Looks for an installed browser.
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";
import { describe, expect, it } from "vite-plus/test";

import { PROCURAR } from "../cofre/navegador/preencherLogin.ts";

const run = NodeUtil.promisify(NodeChildProcess.execFile);

const browser = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => NodeFS.existsSync(path));
const python = ["python3", "python"].find(
  (name) => NodeChildProcess.spawnSync(name, ["-c", "import sys"]).status === 0,
);

const here = (name: string) => NodeURL.fileURLToPath(new URL(name, import.meta.url));

describe.skipIf(!browser || !python)("an assistant's screen in a real browser", () => {
  it("reads what a press reaches", async () => {
    const running = run(python!, [here("./pageProbe.py"), here("./page.raw.py"), browser!], {
      // Below the project's own limit: a busy machine takes several times the usual.
      timeout: 110_000,
    });
    running.child.stdin!.end(PROCURAR);
    const done = await running.catch((error: { stderr: string; killed?: boolean }) => {
      const said = error.stderr.split("\n").filter((line) => line && !line.includes(":ERROR:"));
      // On one line: a test report shows little of a long message.
      // What it died of first.
      throw new Error(`killed=${error.killed} ${said.slice(-6).toReversed().join(" | ")}`);
    });
    expect(JSON.parse(done.stdout)).toEqual({
      "a frame that moved to another site": "Pagar -> refused",
      "scrolled page, point": "a600 -> a600",
      "scrolled page, ref": "a900 -> a900",
      "scrolled page, Enter": "a900 -> Enter,a900",
      "scrolled frame": "s300 -> s300",
      "other site's frame": "s300 -> s300",
      "frame in a frame": "s300 -> s300",
      "zoomed frame": "h20 -> h20",
      "swapped under the pointer": "Pagar -> Pagar",
      "changing under the pointer": "True -> ",
      "a label's words": "Aceito os termos",
      "a link to nowhere": "",
      "Delete nobody was asked about": "what has the keyboard changed: look again",
      Delete: "Delete",
      "a backslash in a file address": expect.stringContaining("can be opened"),
      "before reseal": false,
      "after reseal": true,
    });
  });
});
