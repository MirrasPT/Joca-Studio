import type { JocaFilesCopy } from "@t3tools/client-runtime/state/joca-ficheiros";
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
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";

interface ExplorerDialogProps {
  readonly copy: JocaFilesCopy;
  readonly title: string;
  /** Names the machine when there is more than one. */
  readonly machine: string | null;
  readonly busy: boolean;
  readonly onClose: () => void;
}

export function ConfirmDialog(
  props: ExplorerDialogProps & {
    readonly explanation: string;
    readonly action: string;
    readonly destructive: boolean;
    readonly onConfirm: () => void;
  },
) {
  return (
    <AlertDialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{props.title}</AlertDialogTitle>
          <AlertDialogDescription>
            {props.explanation}
            {props.machine === null ? null : <span className="block">{props.machine}</span>}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={props.busy} />}>
            {props.copy.cancel}
          </AlertDialogClose>
          <Button
            variant={props.destructive ? "destructive" : "default"}
            disabled={props.busy}
            onClick={props.onConfirm}
          >
            {props.action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}

export function NameDialog(
  props: ExplorerDialogProps & {
    readonly initialName: string;
    readonly onSubmit: (name: string) => void;
  },
) {
  const [name, setName] = useState(props.initialName);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() !== "") props.onSubmit(name.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.title}</DialogTitle>
            {props.machine === null ? null : <DialogDescription>{props.machine}</DialogDescription>}
          </DialogHeader>
          <DialogPanel>
            <Input
              autoFocus
              aria-label={props.copy.name}
              value={name}
              disabled={props.busy}
              onChange={(event) => setName(event.target.value)}
              // The extension stays, as in the system's own explorers.
              onFocus={(event) => {
                const dot = props.initialName.lastIndexOf(".");
                event.target.setSelectionRange(0, dot > 0 ? dot : props.initialName.length);
              }}
            />
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" disabled={props.busy} />}>
              {props.copy.cancel}
            </DialogClose>
            <Button type="submit" disabled={props.busy || name.trim() === ""}>
              {props.copy.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
