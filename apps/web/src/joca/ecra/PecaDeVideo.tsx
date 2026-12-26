/** FFmpeg on the computer that prepares recordings: offered before recording, removed in Settings. */
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  JocaScreenStatusResult,
  JocaScreenVideoTool,
  JocaScreenVideoToolInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { formatBytes } from "~/lib/formatBytes";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { screenCommands } from "./estado";

async function readScreenStatus(environmentId: EnvironmentId) {
  const result = await runAtomCommand(
    appAtomRegistry,
    screenCommands.status,
    { environmentId, input: {} },
    { reportFailure: false },
  );
  return result._tag === "Success" ? { environmentId, status: result.value } : null;
}

export function useScreenStatus(environmentId: EnvironmentId | null) {
  const [answer, setAnswer] = useState<{
    readonly environmentId: EnvironmentId;
    readonly status: JocaScreenStatusResult;
  } | null>(null);
  const status = answer?.environmentId === environmentId ? answer.status : null;

  const downloading = status?.videoTool.state === "downloading";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the chat's computer has, and follows a download while it runs
  useEffect(() => {
    if (!environmentId) return;
    const refresh = () =>
      void readScreenStatus(environmentId).then((next) => {
        if (next) setAnswer(next);
      });
    refresh();
    if (!downloading) return;
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, [environmentId, downloading]);

  const changeVideoTool = async (action: JocaScreenVideoToolInput["action"]) => {
    if (!environmentId) return;
    await runAtomCommand(
      appAtomRegistry,
      screenCommands.videoTool,
      { environmentId, input: { action } },
      { reportFailure: false },
    );
    const next = await readScreenStatus(environmentId);
    if (next) setAnswer(next);
  };

  return { status, changeVideoTool };
}

export function VideoToolControls({
  tool,
  onChange,
  onNotNow,
}: {
  readonly tool: JocaScreenVideoTool;
  readonly onChange: (action: JocaScreenVideoToolInput["action"]) => void;
  readonly onNotNow?: () => void;
}) {
  const gt = useGT();
  const size = formatBytes(tool.totalBytes);
  const percent = Math.round((100 * tool.downloadedBytes) / Math.max(1, tool.totalBytes));
  const problem =
    tool.problem === "connection"
      ? gt`The connection failed. It continues where it stopped.`
      : tool.problem === "disk"
        ? gt`There is no room on the disk for it.`
        : tool.problem === "file"
          ? gt`The file arrived damaged. Try again.`
          : null;
  return (
    <div className="flex flex-col gap-2">
      {problem ? (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      ) : null}
      {tool.state === "downloading" ? (
        <div className="flex items-center gap-2">
          <div
            role="progressbar"
            aria-label={gt`Downloading FFmpeg`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted forced-colors:border"
          >
            <div
              className="h-full bg-primary transition-[width] duration-200 forced-colors:bg-[Highlight]"
              style={{ width: `${percent}%` }}
            />
          </div>
          <span className="shrink-0 font-mono text-2xs text-muted-foreground">
            {formatBytes(tool.downloadedBytes)} / {size}
          </span>
          <Button type="button" size="xs" variant="ghost" onClick={() => onChange("cancel")}>
            {gt`Cancel`}
          </Button>
        </div>
      ) : tool.state === "missing" ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="xs" variant="default" onClick={() => onChange("download")}>
            {tool.downloadedBytes > 0 ? gt`Continue download` : gt`Download`} ({size})
          </Button>
          {onNotNow ? (
            <Button type="button" size="xs" variant="secondary" onClick={onNotNow}>
              {gt`Not now`}
            </Button>
          ) : null}
        </div>
      ) : tool.state === "downloaded" ? (
        <Button type="button" size="xs" variant="secondary" onClick={() => onChange("remove")}>
          {gt`Remove`}
        </Button>
      ) : null}
    </div>
  );
}
