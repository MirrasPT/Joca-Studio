import { T, useGT } from "gt-react";
import { type FormEvent, useId, useState } from "react";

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
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Spinner } from "../../components/ui/spinner";
import { apagarAssistente, mostrarApagado } from "./dados";
import type { AssistenteNaLista } from "./lista";

/** The folder is always kept, so what cannot come back is said before the name is asked for. */
export function ApagarAssistente(props: {
  readonly item: AssistenteNaLista;
  readonly aberto: boolean;
  readonly onFechar: () => void;
  readonly onApagado: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const { assistente, environmentId, maquina } = props.item;
  // The button that opened this: the field takes the focus before the dialog can note where it was.
  const [origem] = useState(() => document.activeElement as HTMLElement | null);
  const [escrito, setEscrito] = useState("");
  const [aApagar, setAApagar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const confere = escrito.trim() === assistente.name.trim();

  const apagar = async (event: FormEvent) => {
    event.preventDefault();
    if (!confere || aApagar) return;
    setAApagar(true);
    setFalha(null);
    const resultado = await apagarAssistente(environmentId, {
      assistantId: assistente.id,
      confirmName: escrito,
    });
    setAApagar(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    mostrarApagado({ name: assistente.name, maquina, pasta: resultado.value.keptFolder });
    props.onApagado();
  };

  return (
    <AlertDialog
      open={props.aberto}
      onOpenChange={(aberto) => (aberto || aApagar ? undefined : props.onFechar())}
    >
      <AlertDialogPopup finalFocus={() => origem}>
        <form className="contents" onSubmit={(event) => void apagar(event)}>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Delete ${{ name: assistente.name }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Its bots and routines stop for good, you lose what you allowed it to do, and its chats go to the archive. Its folder is kept on ${{ machine: maquina }}, with the instructions, the memory, the skills and the files. Its screen on the assistants' computer is erased too, with the sites it is signed in to.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1.5 px-6 pb-4">
            <Label htmlFor={id}>{gt`Write “${{ name: assistente.name }}” to confirm`}</Label>
            <Input
              id={id}
              nativeInput
              autoFocus
              autoComplete="off"
              value={escrito}
              disabled={aApagar}
              onChange={(event) => setEscrito(event.currentTarget.value)}
            />
            {falha === null ? null : (
              <p role="alert" className="text-sm text-destructive-foreground">
                {gt`It wasn't deleted: ${{ reason: falha }}`}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogClose
              render={<Button type="button" variant="outline" disabled={aApagar} />}
            >
              <T>Cancel</T>
            </AlertDialogClose>
            <Button type="submit" variant="destructive" disabled={!confere || aApagar}>
              {aApagar ? <Spinner /> : null}
              {falha === null ? <T>Delete and keep the folder</T> : <T>Try again</T>}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
