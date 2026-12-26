/** Where the recorded window is right now, in the same units as the mouse position. */
// oxlint-disable effecttsgo/node-builtin-import -- macOS answers through a small osascript process
import * as NodeChildProcess from "node:child_process";

import type { JocaScreenBounds } from "@t3tools/contracts";
import * as Electron from "electron";

import { JXA_STDIN_ARGS, sendJxaScript } from "../../electron/MacJxa.ts";

export interface FollowedWindow {
  /** `null` while the window is minimized or gone. */
  readonly bounds: () => JocaScreenBounds | null;
  /**
   * The same place in physical pixels, on Windows. The pointer is compared here: one scale cannot
   * convert a window lying across two screens.
   */
  readonly pixeis?: () => JocaScreenBounds | null;
  readonly stop: () => void;
}

const DWMWA_EXTENDED_FRAME_BOUNDS = 9;

async function followOnWindows(handle: bigint): Promise<FollowedWindow> {
  const { DataType, load, open } = await import("ffi-rs");
  open({ library: "joca-user32", path: "user32.dll" });
  open({ library: "joca-dwmapi", path: "dwmapi.dll" });
  const pixeis = () => {
    const minimized = load({
      library: "joca-user32",
      funcName: "IsIconic",
      retType: DataType.Boolean,
      paramsType: [DataType.BigInt],
      paramsValue: [handle],
    });
    if (minimized) return null;
    // `GetWindowRect` counts the invisible resize border, which the picture does not have.
    const rect = Buffer.alloc(16);
    const failed = load({
      library: "joca-dwmapi",
      funcName: "DwmGetWindowAttribute",
      retType: DataType.I32,
      paramsType: [DataType.BigInt, DataType.U32, DataType.U8Array, DataType.U32],
      paramsValue: [handle, DWMWA_EXTENDED_FRAME_BOUNDS, rect, rect.byteLength],
    });
    if (failed !== 0) return null;
    const [left, top] = [rect.readInt32LE(0), rect.readInt32LE(4)];
    const width = rect.readInt32LE(8) - left;
    const height = rect.readInt32LE(12) - top;
    if (width <= 0 || height <= 0) return null;
    return { x: left, y: top, width, height };
  };
  return {
    bounds: () => {
      const lido = pixeis();
      return lido && Electron.screen.screenToDipRect(null, lido);
    },
    pixeis,
    stop: () => undefined,
  };
}

const macScript = (id: number) => `ObjC.import("CoreGraphics");
ObjC.import("Foundation");
function run() {
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  for (;;) {
    const list = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionIncludingWindow, ${id});
    const all = ObjC.deepUnwrap(ObjC.castRefToObject(list)) || [];
    const b = all[0] && all[0].kCGWindowIsOnscreen ? all[0].kCGWindowBounds : null;
    const line = JSON.stringify(b && [b.X, b.Y, b.Width, b.Height]) + "\\n";
    out.writeData($(line).dataUsingEncoding($.NSUTF8StringEncoding));
    $.NSThread.sleepForTimeInterval(0.1);
  }
}`;

function followOnMac(id: number): Promise<FollowedWindow | null> {
  return new Promise((resolve) => {
    const child = NodeChildProcess.spawn("/usr/bin/osascript", JXA_STDIN_ARGS, {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let last: JocaScreenBounds | null = null;
    let pending = "";
    const followed: FollowedWindow = { bounds: () => last, stop: () => void child.kill() };
    child.on("error", () => resolve(null));
    child.on("exit", () => {
      last = null;
      resolve(null);
    });
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (pending + chunk.toString("utf8")).split("\n");
      pending = lines.pop() ?? "";
      const line = lines.at(-1);
      if (line === undefined) return;
      const read = JSON.parse(line) as readonly [number, number, number, number] | null;
      last =
        read && read[2] > 0 && read[3] > 0
          ? { x: read[0], y: read[1], width: read[2], height: read[3] }
          : null;
      resolve(followed);
    });
    sendJxaScript(child.stdin, macScript(id));
  });
}

/** Electron names a window source `window:<HWND or CGWindowNumber>:<n>`. */
export function windowHandleOf(sourceId: string): bigint | undefined {
  const id = /^window:(\d+):/.exec(sourceId)?.[1];
  return id === undefined ? undefined : BigInt(id);
}

/** `null` where the system does not say where a window is. */
export async function followWindow(
  platform: NodeJS.Platform,
  sourceId: string,
): Promise<FollowedWindow | null> {
  const id = windowHandleOf(sourceId);
  if (id === undefined) return null;
  try {
    const followed =
      platform === "win32"
        ? await followOnWindows(id)
        : platform === "darwin"
          ? await followOnMac(Number(id))
          : null;
    if (followed?.bounds()) return followed;
    followed?.stop();
    return null;
  } catch {
    return null;
  }
}
