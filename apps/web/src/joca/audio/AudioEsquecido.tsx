import { jocaAudiosForgotten } from "@t3tools/client-runtime/state/joca-audio";
import {
  jocaAudioForgottenHint,
  jocaAudioForgottenLabel,
} from "@t3tools/client-runtime/state/joca-audio-labels";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, useSyncExternalStore } from "react";

import { toastManager } from "../../components/ui/toast";
import { useStableCallback } from "../../hooks/useStableCallback";
import { buildThreadRouteParams } from "../../threadRoutes";
import { jocaAudioWasReminded, readJocaAudios, subscribeJocaAudios } from "./fila";

/** Says once that an audio never reached its chat. It is never deleted by itself. */
export function JocaForgottenAudio() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const audios = useSyncExternalStore(subscribeJocaAudios, readJocaAudios);
  const tell = useStableCallback(() => {
    const found = jocaAudiosForgotten(audios);
    if (!found) return;
    const { environmentId, threadId, jobIds } = found;
    const id = toastManager.add({
      id: `joca-audio-forgotten:${threadId}`,
      type: "warning",
      title: m(jocaAudioForgottenLabel),
      description: m(jocaAudioForgottenHint),
      timeout: 0,
      actionProps: {
        children: gt`Open chat`,
        onClick: () => {
          toastManager.close(id);
          void navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams({ environmentId, threadId }),
          });
        },
      },
    });
    for (const jobId of jobIds) jocaAudioWasReminded(jobId);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the queue finds out by itself that an audio is old
  useEffect(tell, [audios, tell]);
  return null;
}
