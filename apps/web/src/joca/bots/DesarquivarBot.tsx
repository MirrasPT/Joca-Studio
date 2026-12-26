import { aDesarquivar, paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { usePodePromover, usePromoverBot } from "./estado";

type Arquivado = Pick<
  EnvironmentThreadShell,
  "archivedAt" | "bot" | "deletedAt" | "environmentId" | "id" | "title"
>;
interface Pergunta {
  readonly bot: Arquivado;
  readonly pai: Arquivado;
  readonly responder: (desarquivar: boolean) => void;
}

const refDe = (chat: Arquivado): ScopedThreadRef => ({
  environmentId: chat.environmentId,
  threadId: chat.id,
});

/**
 * A bot comes out of the archive with its chat, or as a chat of its own: alone it would be a bot of
 * a chat nobody can open. `escolher` answers what to unarchive, in order; nothing when there is nothing left to do.
 */
export function useDesarquivarBot(arquivados: ReadonlyArray<Arquivado>): {
  readonly escolher: (chat: Arquivado) => Promise<ReadonlyArray<ScopedThreadRef>>;
  readonly dialogo: ReactNode;
} {
  const [pergunta, setPergunta] = useState<Pergunta | null>(null);
  const escolher = (chat: Arquivado) => {
    const ref = paiDoBot(chat);
    const pai = arquivados.find(
      (outro) => outro.id === ref?.threadId && outro.environmentId === ref.environmentId,
    );
    return pai === undefined
      ? Promise.resolve([refDe(chat)])
      : new Promise<ReadonlyArray<ScopedThreadRef>>((resolve) =>
          setPergunta({
            bot: chat,
            pai,
            responder: (desarquivar) => {
              setPergunta(null);
              resolve(desarquivar ? aDesarquivar(chat, arquivados).map(refDe) : []);
            },
          }),
        );
  };
  return { escolher, dialogo: pergunta === null ? null : <Dialogo {...pergunta} /> };
}

/** Stops at the first that fails; undefined when there was none. */
export async function desarquivarTodos<R extends { readonly _tag: string }>(
  alvos: ReadonlyArray<ScopedThreadRef>,
  desarquivar: (alvo: ScopedThreadRef) => Promise<R>,
): Promise<R | undefined> {
  let ultimo: R | undefined;
  for (const alvo of alvos) {
    ultimo = await desarquivar(alvo);
    if (ultimo._tag === "Failure") break;
  }
  return ultimo;
}

function Dialogo({ bot, pai, responder }: Pergunta) {
  const gt = useGT();
  const { promover, aPromover } = usePromoverBot();
  const podePromover = usePodePromover(refDe(bot));
  return (
    <AlertDialog
      open
      onOpenChange={(aberto) => (aberto || aPromover ? undefined : responder(false))}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Bring back ${{ title: bot.title }}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {gt`It is a bot of “${{ title: pai.title }}”, which is in the archive too. Bring that chat back with its bots, or make this bot a chat of its own.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button type="button" variant="ghost" disabled={aPromover} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          {podePromover ? (
            <Button
              type="button"
              variant="outline"
              disabled={aPromover}
              onClick={() => void promover(refDe(bot)).then(() => responder(false))}
            >
              <T>Make it a chat</T>
            </Button>
          ) : null}
          <Button type="button" disabled={aPromover} onClick={() => responder(true)}>
            <T>Unarchive its chat</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
