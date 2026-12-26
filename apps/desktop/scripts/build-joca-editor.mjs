import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

// oxlint-disable-next-line t3code/no-global-process-runtime -- The compiler targets the actual host; this script has no Effect runtime.
const { arch: hostArch, platform } = process;
const { values } = NodeUtil.parseArgs({
  options: {
    output: { type: "string" },
    arch: { type: "string", default: hostArch },
    // What the package is for, which is not always the machine making it.
    platform: { type: "string", default: platform },
  },
});
// Packaging passes --output and must not ship without the helper; dev builds only copy instead of pasting.
const required = values.output !== undefined;
const win = values.platform === "win32";

if (values.platform !== platform) {
  const place = { win32: "a PC with Windows", darwin: "a Mac" }[values.platform];
  console.error(
    place
      ? `The dictation helper for this package can only be built on ${place}. Run this packaging step there.`
      : `Unsupported platform: ${values.platform}`,
  );
  process.exitCode = 1;
} else if (!win && platform !== "darwin") {
  if (required) throw new Error("Linux packages have no dictation helper.");
} else {
  const targets = { arm64: ["arm64"], x64: ["x86_64"], universal: ["arm64", "x86_64"] }[
    values.arch
  ];
  if (targets === undefined) throw new Error(`Unsupported architecture: ${values.arch}`);
  const desktop = NodeURL.fileURLToPath(new URL("..", import.meta.url));
  const sources = (win ? ["Editor.cs", "Paste.cs", "Acts.cs"] : ["Editor.swift"]).map((file) =>
    NodePath.join(desktop, "src/joca/vozFora", file),
  );
  const output =
    values.output ??
    NodePath.join(
      desktop,
      "build/joca-editor",
      values.arch,
      win ? "joca-editor.exe" : "joca-editor",
    );
  let current = false;
  try {
    const built = NodeFS.statSync(output).mtimeMs;
    current = [...sources, NodeURL.fileURLToPath(import.meta.url)].every(
      (file) => NodeFS.statSync(file).mtimeMs <= built,
    );
  } catch {}
  if (!current) {
    NodeFS.mkdirSync(NodePath.dirname(output), { recursive: true });
    const temporary = `${output}.${process.pid}.tmp`;
    const slices = win ? [] : targets.map((target) => `${temporary}.${target}`);
    try {
      if (win) {
        // Part of every Windows since 10; the program runs on whichever processor the PC has.
        const framework = NodePath.join(
          process.env.SystemRoot ?? "C:\\Windows",
          "Microsoft.NET/Framework64/v4.0.30319",
        );
        const references = [
          "System.Core.dll",
          "System.Drawing.dll",
          "System.Windows.Forms.dll",
          "WPF/UIAutomationClient.dll",
          "WPF/UIAutomationTypes.dll",
          "WPF/WindowsBase.dll",
        ];
        NodeChildProcess.execFileSync(
          NodePath.join(framework, "csc.exe"),
          [
            "/nologo",
            "/codepage:65001",
            "/optimize",
            "/target:exe",
            "/platform:anycpu",
            `/out:${temporary}`,
            ...references.map((file) => `/r:${NodePath.join(framework, file)}`),
            ...sources,
          ],
          { stdio: "inherit", windowsHide: true },
        );
      } else {
        targets.forEach((target, index) =>
          NodeChildProcess.execFileSync(
            "xcrun",
            [
              "swiftc",
              "-O",
              "-target",
              `${target}-apple-macos12.0`,
              ...sources,
              "-o",
              slices[index],
            ],
            { stdio: "inherit" },
          ),
        );
        NodeChildProcess.execFileSync(
          "xcrun",
          ["lipo", "-create", ...slices, "-output", temporary],
          { stdio: "inherit" },
        );
      }
      NodeFS.renameSync(temporary, output);
    } catch (cause) {
      if (required) throw new Error("Could not build the dictation helper.", { cause });
      console.warn(
        "Skipping the dictation helper; dictation in other programs only copies in this build.",
      );
    } finally {
      for (const file of [temporary, ...slices]) NodeFS.rmSync(file, { force: true });
    }
  }
}
