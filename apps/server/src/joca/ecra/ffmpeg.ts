/**
 * Which FFmpeg this computer uses for video: the installed one, or the pinned build the person
 * downloaded. It runs as a separate program, never linked, because that build is GPL.
 */
// oxlint-disable effecttsgo/node-builtin-import -- asks the operating system for a program
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import type { ModelFile } from "../../speech/SpeechModelStore.ts";

const RELEASE = "n8.1.2-2";
const build = (name: string, size: number, sha256: string): ModelFile => ({
  id: "shaka-project/static-ffmpeg-binaries",
  revision: RELEASE,
  filename: name,
  size,
  sha256,
  url: `https://github.com/shaka-project/static-ffmpeg-binaries/releases/download/${RELEASE}/${name}`,
});

// Sizes and SHA-256 read from the GitHub release on 2026-12-23.
const windows = build(
  "ffmpeg-win-x64.exe",
  53_738_496,
  "e86f2793c73ae6ab4256428a7b5a75a3d323fcd743a7272a948e77f916a87da0",
);
const BUILDS: Readonly<Record<string, ModelFile>> = {
  "win32-x64": windows,
  // Windows 11 on ARM runs x64 programs, and the release has no ARM build.
  "win32-arm64": windows,
  "darwin-arm64": build(
    "ffmpeg-osx-arm64",
    34_833_592,
    "bae78d9849a6e99eadcc83872f4de68adbd149d0847290bbada612d25c12f15e",
  ),
  "darwin-x64": build(
    "ffmpeg-osx-x64",
    42_745_472,
    "241c8d5718ceb8b6741887cc13b70cf2b07bf5393356407c83fafe798d0b0930",
  ),
  "linux-arm64": build(
    "ffmpeg-linux-arm64",
    36_523_320,
    "6e7b1d7d1aa8c35e3fedd78a140aa0968717aeb7386ecfb0ee00773d9f0a4503",
  ),
  "linux-x64": build(
    "ffmpeg-linux-x64",
    48_299_480,
    "9eac5b2b5076db5ff853a6fa0dcd6b8de7d0cac8481eadda6c47cd935825f1ee",
  ),
};

export const ffmpegBuildFor = (platform: string, arch: string): ModelFile | undefined =>
  BUILDS[`${platform}-${arch}`];

let downloaded: string | null = null;
let command = "ffmpeg";

/** The command every video step runs. */
export const ffmpegCommand = (): string => command;

/** Points at the downloaded build, or forgets it with `null`. */
export function useDownloadedFfmpeg(file: string | null): void {
  if (file !== null) NodeFS.chmodSync(file, 0o700);
  downloaded = file;
}

/** Some Linux packages ship FFmpeg without H.264, which cutting needs. */
function works(program: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      program,
      ["-hide_banner", "-encoders"],
      { timeout: 10_000, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, stdout) => resolve(!error && stdout.includes("libx264")),
    );
    child.on("error", () => resolve(false));
  });
}

/** Where FFmpeg comes from now. Looks every time, so installing it needs no restart. */
export async function findFfmpeg(): Promise<"system" | "downloaded" | null> {
  if (await works("ffmpeg")) {
    command = "ffmpeg";
    return "system";
  }
  if (downloaded !== null && (await works(downloaded))) {
    command = downloaded;
    return "downloaded";
  }
  return null;
}
