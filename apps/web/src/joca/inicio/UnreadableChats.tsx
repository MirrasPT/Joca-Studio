import { useAtomValue } from "@effect/atom-react";
import { createUnreadableThreadsAtom } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";

import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { environmentCatalog } from "../../connection/catalog";
import { environmentShell } from "../../state/shell";

const unreadableThreadsAtom = createUnreadableThreadsAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  shellStateValueAtom: environmentShell.stateValueAtom,
});

/** Says that the chat list is short of the chats a stored row no longer lets the server read. */
export function JocaUnreadableChats() {
  const gt = useGT();
  const count = useAtomValue(unreadableThreadsAtom);
  if (count === 0) return null;
  return (
    <div className="px-2 pb-2">
      <Alert variant="warning">
        <AlertTitle>
          {count === 1
            ? gt`There is 1 chat I can't read.`
            : gt`There are ${{ count }} chats I can't read.`}
        </AlertTitle>
        <AlertDescription>{gt`Nothing was deleted. Restoring a backup may help.`}</AlertDescription>
      </Alert>
    </div>
  );
}
