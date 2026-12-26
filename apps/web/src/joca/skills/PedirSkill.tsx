import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { useAbrirAssistente } from "../assistentes/abrir";
import type { AssistenteNaLista } from "../assistentes/lista";
import { pedirSkill } from "./rpc";

/** Asks an assistant to write a skill; it comes back to the page for the person to install. */
export function PedirSkill(props: {
  readonly environmentId: EnvironmentId;
  readonly assistentes: ReadonlyArray<AssistenteNaLista>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const abrir = useAbrirAssistente();
  const [escolhido, setEscolhido] = useState(props.assistentes[0]?.assistente.id);
  const [texto, setTexto] = useState("");
  const [aEnviar, setAEnviar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const assistente = props.assistentes.find((item) => item.assistente.id === escolhido)?.assistente;

  const enviar = async () => {
    if (assistente === undefined) return;
    setAEnviar(true);
    setFalha(null);
    const resultado = await pedirSkill(props.environmentId, {
      assistantId: assistente.id,
      request: texto.trim(),
    });
    setAEnviar(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    props.onClose();
    await abrir({
      environmentId: props.environmentId,
      assistantId: assistente.id,
      name: assistente.name,
      mainThreadId: resultado.value.threadId,
    });
  };

  return (
    <Dialog open onOpenChange={(aberto) => (aberto ? undefined : props.onClose())}>
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (texto.trim() !== "") void enviar();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Ask an assistant to write a skill</T>
            </DialogTitle>
            <DialogDescription>
              <T>When it is ready it shows up on this page, and only you can install it.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {props.assistentes.length < 2 ? null : (
                <Select value={escolhido} onValueChange={(novo) => novo && setEscolhido(novo)}>
                  <SelectTrigger aria-label={gt`Who writes it`}>
                    <SelectValue>
                      <span data-joca-sem-traducao>{assistente?.name}</span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {props.assistentes.map((item) => (
                      <SelectItem key={item.assistente.id} value={item.assistente.id}>
                        <span data-joca-sem-traducao>{item.assistente.name}</span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              )}
              <div className="flex flex-col gap-2">
                <Label htmlFor={id}>
                  <T>What should it know how to do?</T>
                </Label>
                <Textarea
                  id={id}
                  value={texto}
                  onChange={(event) => setTexto(event.target.value)}
                  placeholder={gt`Example: turn my meeting notes into a short summary with the next steps.`}
                  autoFocus
                />
              </div>
              {falha === null ? null : (
                <p role="alert" className="text-sm text-destructive-foreground">
                  {falha}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={aEnviar || texto.trim() === ""}>
              <T context="sends the request to an assistant">Ask</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
