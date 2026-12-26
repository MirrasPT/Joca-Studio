import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { useEnvironmentConnected } from "../../state/environments";
import { textDirection } from "../../textDirection";
import { usePodePromover, usePromoverBot } from "./estado";

/** Inside a bot: the way back to its chat, and the one way to make it an ordinary chat. */
export function CabecalhoDoBot(props: {
  readonly threadRef: ScopedThreadRef;
  /** Null when its chat can no longer be named. */
  readonly parentTitle: string | null;
  readonly onOpenParent: () => void;
}) {
  const gt = useGT();
  const { promover, aPromover } = usePromoverBot();
  const podePromover = usePodePromover(props.threadRef);
  const ligada = useEnvironmentConnected(props.threadRef.environmentId);
  return (
    <div className="flex min-w-0 shrink items-center gap-1.5">
      {props.parentTitle === null ? null : (
        <Button
          type="button"
          variant="outline"
          size="compact"
          className="min-w-0 max-w-56 shrink"
          aria-label={gt`Back to the chat ${{ title: props.parentTitle }}`}
          onClick={props.onOpenParent}
        >
          <ArrowLeftIcon aria-hidden />
          <span className="shrink-0">{gt`Bot of`}</span>
          <span className="min-w-0 truncate" dir={textDirection(props.parentTitle)}>
            {props.parentTitle}
          </span>
        </Button>
      )}
      {podePromover ? (
        <Button
          type="button"
          variant="outline"
          size="compact"
          className="shrink-0"
          disabled={aPromover || !ligada}
          title={ligada ? undefined : gt`Its machine is off`}
          onClick={() => void promover(props.threadRef)}
        >
          {aPromover ? <Spinner size="xs" /> : null}
          {gt`Make it a chat`}
        </Button>
      ) : null}
    </div>
  );
}
