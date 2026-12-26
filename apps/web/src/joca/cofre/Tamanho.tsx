// Joca Studio — antes de fazer uma cópia à mão: o que leva, quanto pesa e o que fica de fora.
import { backupSectionLabel } from "@t3tools/client-runtime/state/joca-cofre";
import { JOCA_BACKUP_LEFT_OUT } from "@t3tools/client-runtime/state/joca-passar";
import type { JocaBackupPreview } from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";

import { medirCopia } from "./rpc";

export function DialogoTamanho(props: {
  readonly onFechar: () => void;
  readonly onFazer: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [medida, setMedida] = useState<JocaBackupPreview | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures on the server when the dialog opens
  useEffect(() => {
    let atual = true;
    void medirCopia().then((resultado) => {
      if (!atual) return;
      if (resultado._tag === "Success") setMedida(resultado.value);
      else setErro(resultado.error);
    });
    return () => {
      atual = false;
    };
  }, []);

  return (
    <DialogPopup className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{gt`Make a backup`}</DialogTitle>
        <DialogDescription>
          {medida === null
            ? (erro ?? gt`Measuring…`)
            : gt`About ${{ size: formatBytes(medida.sizeBytes) }} before compression.`}
        </DialogDescription>
      </DialogHeader>
      {medida === null ? null : (
        <DialogPanel>
          <div className="flex flex-col gap-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {medida.sections.map((seccao) => {
                const nome = backupSectionLabel(seccao.id);
                return (
                  <div key={seccao.id} className="contents">
                    <dt className="text-muted-foreground">{nome === null ? seccao.id : m(nome)}</dt>
                    <dd>
                      {seccao.items === 1 ? gt`1 item` : gt`${{ count: seccao.items }} items`} ·{" "}
                      {formatBytes(seccao.sizeBytes)}
                    </dd>
                  </div>
                );
              })}
            </dl>
            <div>
              <p className="text-muted-foreground">{gt`Not in the backup`}</p>
              <ul className="mt-1 list-disc ps-5">
                {medida.leftOut.map((fora) => (
                  <li key={fora}>{m(JOCA_BACKUP_LEFT_OUT[fora])}</li>
                ))}
              </ul>
            </div>
            {medida.skippedLinks > 0 ? (
              <p>{gt`${{ count: medida.skippedLinks }} shortcuts are not followed, so they are not copied.`}</p>
            ) : null}
          </div>
        </DialogPanel>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={props.onFechar}>
          {gt`Cancel`}
        </Button>
        <Button type="button" disabled={medida === null && erro === null} onClick={props.onFazer}>
          {gt`Back up`}
        </Button>
      </DialogFooter>
    </DialogPopup>
  );
}
