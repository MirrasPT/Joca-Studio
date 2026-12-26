import { useAtomValue } from "@effect/atom-react";
import { memoryScopeKey } from "@t3tools/client-runtime/state/joca-memoria";
import type { EnvironmentId, OrchestrationV2TurnItem } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { InlineButton } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { correrEm } from "../assistente/avisos/rpc";
import { memoryCommands } from "./comandos";
import { memorySync } from "./sincronizar";
import { textoDoEcra } from "~/joca/i18n/texto";

/** On the chat's line about the memory: takes back what was saved, and opens what waits for a yes. */
export function LinhaDaMemoria(props: Parameters<typeof DesfazerMemoria>[0]) {
  const router = useRouter();
  const [primeira] = props.notice.jocaMemory?.waiting ?? [];
  return (
    <>
      <DesfazerMemoria {...props} />
      {primeira === undefined ? null : (
        <InlineButton
          onClick={(event) => {
            event.stopPropagation();
            const alvo = new URLSearchParams({
              machine: props.environmentId,
              memory: memoryScopeKey(primeira),
            });
            router.history.push(`/settings/assistants?${alvo}#joca-memoria`);
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <T context="opens the memory changes that wait for a yes">See</T>
        </InlineButton>
      )}
    </>
  );
}

function DesfazerMemoria(props: {
  readonly environmentId: EnvironmentId;
  readonly notice: Extract<OrchestrationV2TurnItem, { readonly type: "system_notice" }>;
}) {
  const gt = useGT();
  const { environmentId, notice } = props;
  const podeMudar = useAtomValue(memoryCommands.undo.permissionAtom(environmentId));
  const [aDesfazer, setADesfazer] = useState(false);
  const memoria = notice.jocaMemory;
  if (memoria === undefined || memoria.changes.length === 0) return null;
  if (memoria.undone) {
    return (
      <span className="min-w-0 text-sm wrap-anywhere text-muted-foreground">
        {(memoria.notRestored ?? []).length === 0 ? (
          <T context="what was saved in the memory was taken back">Undone</T>
        ) : (
          gt`Undone, except: ${{ facts: (memoria.notRestored ?? []).map((facto) => `«${facto}»`).join(", ") }}`
        )}
      </span>
    );
  }
  if (!podeMudar) return null;
  const desfazer = async () => {
    setADesfazer(true);
    const resultado = await correrEm(environmentId, memoryCommands.undo, {
      threadId: notice.threadId,
      itemId: notice.id,
    });
    setADesfazer(false);
    if (resultado._tag === "Success") return void memorySync.run();
    toastManager.add({
      type: "error",
      title: gt`It is still in the memory`,
      description: textoDoEcra(resultado.error),
    });
  };
  return (
    <InlineButton
      disabled={aDesfazer}
      aria-label={gt`Take this out of the memory`}
      onClick={(event) => {
        event.stopPropagation();
        void desfazer();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <T context="takes back what was saved in the memory">Take back</T>
    </InlineButton>
  );
}
