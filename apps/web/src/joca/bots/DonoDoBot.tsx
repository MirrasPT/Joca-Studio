import { paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { useArchivedThreadSnapshots } from "../../lib/archivedThreadsState";
import { useBotSemPai } from "../sidebar/foraDosChats";

/** On the row of a bot listed by itself, because the chat it belongs to is not in the lists. */
export function DonoDoBot({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const sozinho = useBotSemPai({ environmentId: thread.environmentId, threadId: thread.id });
  const pai = paiDoBot(thread);
  return sozinho && pai !== null ? <NomeDoPai pai={pai} /> : null;
}

function NomeDoPai({ pai }: { readonly pai: ScopedThreadRef }) {
  const gt = useGT();
  const { snapshots } = useArchivedThreadSnapshots([pai.environmentId]);
  const title = snapshots
    .flatMap(({ snapshot }) => snapshot.threads)
    .find((chat) => chat.id === pai.threadId)?.title;
  const texto = title === undefined ? gt`Bot of a chat not here` : gt`Bot of ${{ title }}`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="min-w-0 max-w-[28%] truncate text-muted-foreground text-xs" dir="auto" />
        }
      >
        {texto}
      </TooltipTrigger>
      <TooltipPopup>{texto}</TooltipPopup>
    </Tooltip>
  );
}
