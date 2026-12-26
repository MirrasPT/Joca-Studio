import { useGT } from "gt-react";

import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../../components/ui/dialog";
import { PainelMemoria } from "./PainelMemoria";

export function DialogoMemoria(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? (
        <DialogPopup className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{gt`Assistant's memory`}</DialogTitle>
            <DialogDescription>
              {gt`What the assistant remembers between conversations. It reads it at the start of each conversation and once a day.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <PainelMemoria />
          </DialogPanel>
        </DialogPopup>
      ) : null}
    </Dialog>
  );
}
