// oxlint-disable effecttsgo/node-builtin-import -- the SDK is loaded with Node's own require, from a real folder.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import { expect, it } from "vite-plus/test";

import { loadCursorSdk, useCursorSdkFrom } from "./sdk.ts";

const requireHere = NodeModule.createRequire(import.meta.url);

it("gives the downloaded SDK the app's zod when the data folder is behind a link", () => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-cursor-sdk-"));
  try {
    const sdk = NodePath.join(folder, "real/node_modules/@cursor/sdk");
    NodeFS.mkdirSync(sdk, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(sdk, "index.js"), 'exports.zod = require("zod/v4");');
    // Found first when the app does not answer for zod, whatever else this computer has.
    const other = NodePath.join(folder, "real/node_modules/zod/v4");
    NodeFS.mkdirSync(other, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(other, "index.js"), "");
    NodeFS.symlinkSync(NodePath.join(folder, "real"), NodePath.join(folder, "link"), "junction");
    useCursorSdkFrom(NodePath.join(folder, "link"));
    const appZod = requireHere("zod/v4");
    expect(Reflect.get(loadCursorSdk(), "zod")).toBe(appZod);
  } finally {
    NodeFS.rmSync(folder, { recursive: true, force: true });
  }
});

// oxlint-disable-next-line t3code/no-global-process-runtime -- the real computer, as the SDK reads it.
const { platform, arch } = process;
const HELPERS = `node_modules/@cursor/sdk-${platform}-${arch}`;
const EXE = platform === "win32" ? ".exe" : "";

/** A package of the helpers' name, whose parsers say who they are when the SDK loads them. */
function writeHelpers(folder: string, name: string, loaded: string) {
  const say = `require("node:fs").appendFileSync(${JSON.stringify(loaded)}, "${name}\\n");`;
  for (const [file, content] of [
    ["vendor/tree-sitter/index.js", say],
    ["vendor/tree-sitter-bash/index.js", say],
    [`bin/rg${EXE}`, ""],
    [`bin/cursorsandbox${EXE}`, ""],
  ] as const) {
    const path = NodePath.join(folder, HELPERS, file);
    NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
    NodeFS.writeFileSync(path, content, { mode: 0o755 });
  }
}

/**
 * The real worker and the real SDK, run by a program that has helpers of someone else's in a folder
 * above it, and told by the environment to use two of them.
 */
async function openSession(prepare: (downloaded: string) => void) {
  const folder = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-cursor-helpers-")),
  );
  try {
    const at = (path: string) => NodePath.join(folder, path);
    const loaded = at("loaded.txt");
    for (const path of ["app", "home", "project", "data/node_modules/@cursor"]) {
      NodeFS.mkdirSync(at(path), { recursive: true });
    }
    writeHelpers(folder, "theirs", loaded);
    writeHelpers(at("data"), "downloaded", loaded);
    const sdk = NodePath.resolve(requireHere.resolve("@cursor/sdk"), "../../..");
    NodeFS.symlinkSync(sdk, at("data/node_modules/@cursor/sdk"), "junction");
    prepare(at("data"));
    NodeFS.writeFileSync(
      at("app/worker.mjs"),
      `import * as NodeFS from "node:fs";
      const [named, worker, services, sdk] = process.argv.slice(2);
      process.on("exit", () => NodeFS.writeFileSync(named, JSON.stringify(process.env)));
      const { runCursorSdkWorker } = await import(worker);
      await runCursorSdkWorker((await import(services)).layer, sdk);`,
    );
    const child = NodeChildProcess.spawn(
      process.execPath,
      [
        at("app/worker.mjs"),
        at("named.json"),
        new URL("./CursorAgentSdkWorker.ts", import.meta.url).href,
        NodeURL.pathToFileURL(requireHere.resolve("@effect/platform-node/NodeServices")).href,
        at("data"),
      ],
      {
        cwd: at("project"),
        env: {
          SystemRoot: process.env.SystemRoot,
          HOME: at("home"),
          USERPROFILE: at("home"),
          // Nothing leaves this computer.
          CURSOR_BACKEND_URL: "http://127.0.0.1:9",
          CURSOR_API_BASE_URL: "http://127.0.0.1:9",
          CURSOR_RIPGREP_PATH: at(`${HELPERS}/bin/rg${EXE}`),
          CURSOR_SDK_SANDBOX_BINARY: at(`${HELPERS}/bin/cursorsandbox${EXE}`),
        },
        windowsHide: true,
      },
    );
    let errors = "";
    child.stderr.on("data", (chunk) => (errors += chunk));
    const exited = new Promise((resolve) => child.once("exit", resolve));
    // Full access, so opening also primes the sandbox, which loads every helper.
    child.stdin.write(
      `${JSON.stringify({
        id: 1,
        type: "open",
        operation: "create",
        threadId: "thread",
        providerSessionId: "session",
        options: {
          apiKey: "not-a-key",
          model: { id: "auto" },
          local: { cwd: at("project"), settingSources: [], sandboxOptions: { enabled: false } },
        },
      })}\n`,
    );
    let answer: string | undefined;
    for await (const line of NodeReadline.createInterface({ input: child.stdout })) {
      if (!line.includes('"type":"response"')) continue;
      answer = line;
      break;
    }
    child.stdin.end();
    await exited;
    expect(answer, errors).toBeDefined();
    return {
      answer: answer ?? "",
      loaded: NodeFS.existsSync(loaded) ? NodeFS.readFileSync(loaded, "utf8") : "",
      named: JSON.parse(NodeFS.readFileSync(at("named.json"), "utf8")) as Record<string, string>,
      helpers: at(`data/${HELPERS}`),
    };
  } finally {
    NodeFS.rmSync(folder, { recursive: true, force: true });
  }
}

it("runs only the downloaded helpers, whatever is above the app or in the environment", async () => {
  const { loaded, named, helpers } = await openSession(() => {});
  expect(loaded).toBe("downloaded\ndownloaded\n");
  expect(named).toMatchObject({
    CURSOR_TREE_SITTER_VENDOR_DIR: NodePath.join(helpers, "vendor"),
    CURSOR_RIPGREP_PATH: NodePath.join(helpers, `bin/rg${EXE}`),
    CURSOR_SDK_SANDBOX_BINARY: NodePath.join(helpers, `bin/cursorsandbox${EXE}`),
  });
});

it("says which downloaded helper is missing instead of looking for another", async () => {
  const { answer, loaded } = await openSession((downloaded) =>
    NodeFS.rmSync(NodePath.join(downloaded, HELPERS, `bin/rg${EXE}`)),
  );
  expect(answer).toContain(`rg${EXE} is missing`);
  expect(loaded).toBe("");
});
