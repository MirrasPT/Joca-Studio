import { useAtomValue } from "@effect/atom-react";
import { createRoutineChatsAtom } from "@t3tools/client-runtime/state/joca-rotinas";

import { environmentIdentitiesAtom } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";

const chatsDasRotinasAtom = createRoutineChatsAtom(environmentIdentitiesAtom, (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

/** `<environmentId>:<threadId>` of every chat a routine opened for its work. */
export const useChatsDasRotinas = () => useAtomValue(chatsDasRotinasAtom);
