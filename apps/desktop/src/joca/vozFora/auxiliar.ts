// oxlint-disable effecttsgo/node-builtin-import -- Private, line-oriented pipe owned by the desktop IPC scope.
// oxlint-disable effecttsgo/global-timers -- Bound each native request, including unresponsive UI Automation providers.
import * as NodeChildProcess from "node:child_process";
import * as NodeReadline from "node:readline";

export async function launchEditor(executable: string) {
  const child = NodeChildProcess.spawn(executable, [], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
  });
  let closed = false;
  const waiting: Array<{ readonly answer: (line: string) => void; readonly limit: number }> = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  // One answer at a time: a request behind a slow paste only starts counting when its turn comes.
  const watch = () => {
    clearTimeout(timeout);
    if (waiting[0]) timeout = setTimeout(close, waiting[0].limit);
  };
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    child.kill();
    for (const { answer } of waiting.splice(0)) answer("");
  };
  child.on("error", close);
  child.stdin.on("error", close);
  child.once("close", close);
  const lines = NodeReadline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const done = waiting.shift();
    watch();
    done?.answer(line);
  });
  const request = (line: string, limit = 3000) =>
    new Promise<string>((resolve) => {
      if (closed || waiting.length >= 16) return resolve("");
      waiting.push({ answer: resolve, limit });
      if (waiting.length === 1) watch();
      child.stdin.write(line + "\n");
    });
  // The next dictation may already be recording with its shortcut held down: keys sent now would
  // join it into another shortcut, so the words wait for the release.
  const insert = async (identity: string, text: string, until: number) => {
    for (;;) {
      const answer = await request("insert " + identity + " " + text, 12_000);
      if (answer !== "held" || until < performance.now()) return answer;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  if ((await request("ready")) !== "ready") {
    close();
    return null;
  }
  return {
    request,
    insert,
    close,
    available: () => !closed && waiting.length === 0,
    alive: () => !closed,
  };
}
export type Editor = NonNullable<Awaited<ReturnType<typeof launchEditor>>>;
