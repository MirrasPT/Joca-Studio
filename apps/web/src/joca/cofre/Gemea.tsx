// Joca Studio — duas máquinas com o mesmo cofre: diz qual é qual e deixa a pessoa escolher. Nada se escolhe sozinho.
import { newerVaultCopy } from "@t3tools/client-runtime/state/joca-cofre";
import type { JocaVaultStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";

import { dataCurta } from "./datas";

export function DuasCasas(props: {
  readonly twin: NonNullable<JocaVaultStatus["twin"]>;
  readonly disabled: boolean;
  readonly onUsarAOutra: () => void;
}) {
  const gt = useGT();
  const { here, machine, there } = props.twin;
  const [aberto, setAberto] = useState(false);
  const recente = newerVaultCopy(props.twin);
  return (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p className="font-medium">{gt`Two machines have this same vault`}</p>
      <ul className="flex flex-col gap-1">
        <li>
          {gt`This machine. Entries: ${{ count: here.entries }}. Last change: ${{ date: dataCurta(here.changedAt) }}`}
          {recente === "here" ? ` · ${gt`most recent`}` : null}
        </li>
        <li className="wrap-anywhere">
          {gt`${{ name: machine.label }}. Entries: ${{ count: there.entries }}. Last change: ${{ date: dataCurta(there.changedAt) }}`}
          {recente === "there" ? ` · ${gt`most recent`}` : null}
        </li>
      </ul>
      <p className="text-muted-foreground">
        {gt`What you save on one does not show on the other. To keep this one, open these settings on the other machine and choose this machine there.`}
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={props.disabled}
        onClick={() => setAberto(true)}
      >{gt`Use the one on ${{ name: machine.label }}`}</Button>
      <AlertDialog open={aberto} onOpenChange={setAberto}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Use the vault on ${{ name: machine.label }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`What was saved only on this machine stops showing. This copy is not deleted: it stays encrypted in the app’s folder here.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              onClick={() => {
                setAberto(false);
                props.onUsarAOutra();
              }}
            >{gt`Use that one`}</Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
