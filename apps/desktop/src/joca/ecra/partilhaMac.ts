// JOCA: VOZ-LIVE — the macOS process that says which windows are on screen, one reading per
// question. The questions go over a pipe of their own (descriptor 3): the script itself takes stdin.
// oxlint-disable effecttsgo/node-builtin-import -- macOS answers through a small osascript process
import * as NodeChildProcess from "node:child_process";
import type * as NodeStream from "node:stream";

import { JXA_STDIN_ARGS, sendJxaScript } from "../../electron/MacJxa.ts";
import type { Arrancar } from "./partilha.ts";

const MAC_SCRIPT = `ObjC.import("CoreGraphics");
ObjC.import("Foundation");
function run() {
  const asked = $.NSFileHandle.alloc.initWithFileDescriptor(3);
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  let pending = "";
  for (;;) {
    const data = asked.availableData;
    if (Number(data.length) === 0) return;
    pending += $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding).js;
    const numbers = pending.split("\\n");
    pending = numbers.pop();
    for (const number of numbers) {
      const list = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, $.kCGNullWindowID);
      const all = ObjC.deepUnwrap(ObjC.castRefToObject(list)) || [];
      const line = JSON.stringify([Number(number), all.map((w) => {
        const b = w.kCGWindowBounds;
        return [w.kCGWindowNumber, w.kCGWindowOwnerName || "", w.kCGWindowName || "", b.X, b.Y, b.Width, b.Height];
      })]) + "\\n";
      out.writeData($(line).dataUsingEncoding($.NSUTF8StringEncoding));
    }
  }
}`;

export const arrancarNoMac: Arrancar = (ouvir, perdido) => {
  const filho = NodeChildProcess.spawn("/usr/bin/osascript", JXA_STDIN_ARGS, {
    stdio: ["pipe", "pipe", "ignore", "pipe"],
  });
  const perguntas = filho.stdio[3] as NodeStream.Writable | null | undefined;
  // A write error means osascript already exited, which `exit` says.
  perguntas?.on("error", () => undefined);
  filho.on("error", perdido);
  filho.on("exit", perdido);
  let pendente = "";
  filho.stdout?.on("data", (pedaco: Buffer) => {
    const linhas = (pendente + pedaco.toString("utf8")).split("\n");
    pendente = linhas.pop() ?? "";
    for (const linha of linhas) ouvir(linha);
  });
  sendJxaScript(filho.stdin, MAC_SCRIPT);
  return {
    perguntar: (numero) => void perguntas?.write(`${numero}\n`),
    fechar: () => void filho.kill(),
  };
};
