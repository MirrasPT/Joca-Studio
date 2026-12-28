// Joca Studio — one screen opened: the person watches it, takes the mouse and keyboard, and gives
// them back. The server refuses every input from someone who has not taken it.
import {
  createJocaInputQueue,
  createJocaWheel,
  type JocaScreenEntry,
  jocaAddress,
  jocaKeyAction,
  jocaScreenPoint,
} from "@t3tools/client-runtime/state/joca-virtual";
import type { EnvironmentId, JocaVirtualAction, JocaVirtualScreen } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { type FormEvent, type MouseEvent, useState } from "react";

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
import { Input } from "../../components/ui/input";
import { Spinner } from "../../components/ui/spinner";
import { useEnvironmentQuery } from "../../state/query";
import { avisarSeFalhou, correrEm } from "../assistente/avisos/rpc";
import { virtualAtoms, virtualComandos } from "./dados";

export function EcraAberto(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: JocaScreenEntry;
  readonly nome: string;
  readonly podeOperar: boolean;
  readonly ocupado: boolean;
  readonly onAssumir: () => void;
  readonly onDevolver: () => void;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const { environmentId, entry } = props;
  return (
    <Dialog open onOpenChange={(aberto) => (aberto ? undefined : props.onFechar())}>
      <DialogPopup className="max-w-5xl" bottomStickOnMobile={false}>
        <DialogHeader>
          <DialogTitle>{gt`Screen of ${{ name: props.nome }}`}</DialogTitle>
          <DialogDescription>
            <QuemTemORato inControl={entry.inControl} />
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <CorpoDoEcra environmentId={environmentId} entry={entry} nome={props.nome} />
        </DialogPanel>
        <DialogFooter>
          <BotaoDoControlo {...props} inControl={entry.inControl} />
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function QuemTemORato({ inControl }: { readonly inControl: boolean }) {
  const gt = useGT();
  return inControl
    ? gt`You have the mouse and keyboard. The assistant waits until you give them back.`
    : gt`You are watching. Take the mouse and keyboard to sign in or to help.`;
}

export function BotaoDoControlo(props: {
  readonly inControl: boolean;
  readonly podeOperar: boolean;
  readonly ocupado: boolean;
  readonly onAssumir: () => void;
  readonly onDevolver: () => void;
}) {
  const gt = useGT();
  return (
    <Button
      disabled={!props.podeOperar || props.ocupado}
      onClick={props.inControl ? props.onDevolver : props.onAssumir}
    >
      {props.inControl ? gt`Give back to the assistant` : gt`Take mouse and keyboard`}
    </Button>
  );
}

/** The live picture of an open screen and, for who has the mouse, the address to open. */
export function CorpoDoEcra(props: {
  readonly environmentId: EnvironmentId;
  readonly entry: JocaScreenEntry;
  readonly nome: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, entry } = props;
  const imagem = useEnvironmentQuery(
    entry.open
      ? virtualAtoms.openScreen({ environmentId, input: { assistantId: entry.screenId } })
      : null,
    m,
  );
  const [endereco, setEndereco] = useState("");
  const falhou = gt`The screen didn't receive that`;
  const [enviar] = useState(() =>
    createJocaInputQueue(async (action) => {
      avisarSeFalhou(
        falhou,
        await correrEm(environmentId, virtualComandos.input, {
          assistantId: entry.screenId,
          action,
        }),
      );
    }),
  );

  const ir = (event: FormEvent) => {
    event.preventDefault();
    const url = jocaAddress(endereco);
    if (url === null) return;
    enviar({ op: "navigate", url });
    setEndereco("");
  };

  return (
    <div className="space-y-2">
      {entry.inControl ? (
        <form className="flex gap-2" onSubmit={ir}>
          <Input
            value={endereco}
            onChange={(event) => setEndereco(event.target.value)}
            aria-label={gt`Address to open`}
            placeholder="example.com"
          />
          <Button type="submit" variant="outline" disabled={jocaAddress(endereco) === null}>
            {gt`Open address`}
          </Button>
        </form>
      ) : null}
      {imagem.data ? (
        <Superficie
          imagem={imagem.data}
          nome={props.nome}
          mandar={entry.inControl ? enviar : null}
        />
      ) : (
        <div className="flex aspect-[16/10] w-full items-center justify-center gap-2 rounded-md border bg-muted text-muted-foreground text-sm">
          {imagem.error ?? (
            <>
              <Spinner />
              {gt`Opening the screen…`}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The picture of the screen. With `mandar`, what the person does on it goes to the screen. */
function Superficie(props: {
  readonly imagem: JocaVirtualScreen;
  readonly nome: string;
  readonly mandar: ((action: JocaVirtualAction) => void) | null;
}) {
  const gt = useGT();
  const { imagem, mandar } = props;
  const [roda] = useState(createJocaWheel);

  const ponto = (node: HTMLElement, at: { readonly clientX: number; readonly clientY: number }) => {
    const caixa = node.getBoundingClientRect();
    return jocaScreenPoint(
      { x: at.clientX - caixa.left, y: at.clientY - caixa.top },
      caixa,
      imagem,
    );
  };

  const clicar = (event: MouseEvent<HTMLDivElement>, button: "left" | "right") => {
    event.preventDefault();
    event.currentTarget.focus();
    mandar?.({ op: "click", ...ponto(event.currentTarget, event), button });
  };

  // React's wheel listener cannot stop the dialog from scrolling along.
  const comRoda = (node: HTMLDivElement | null) => {
    if (!node || !mandar) return;
    const rodar = (event: WheelEvent) => {
      event.preventDefault();
      const down = roda(event.deltaY * (event.deltaMode === 1 ? 40 : 1));
      if (down !== 0) mandar({ op: "scroll", ...ponto(node, event), down });
    };
    node.addEventListener("wheel", rodar, { passive: false });
    return () => node.removeEventListener("wheel", rodar);
  };

  return (
    <div
      ref={comRoda}
      role={mandar ? "application" : "img"}
      aria-label={gt`Screen of ${{ name: props.nome }}`}
      tabIndex={mandar ? 0 : -1}
      className="aspect-[16/10] w-full overflow-hidden rounded-md border bg-black outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-[controlo=true]:cursor-crosshair"
      data-controlo={mandar !== null}
      onClick={(event) => clicar(event, "left")}
      onContextMenu={(event) => clicar(event, "right")}
      onKeyDown={(event) => {
        if (!mandar || event.nativeEvent.isComposing) return;
        const action = jocaKeyAction(event);
        if (!action) return;
        // Escape and the app's own shortcuts are the screen's while it has the focus.
        event.preventDefault();
        event.stopPropagation();
        mandar(action);
      }}
      onPaste={(event) => {
        const text = event.clipboardData.getData("text/plain");
        if (!mandar || !text) return;
        event.preventDefault();
        mandar({ op: "type", text });
      }}
    >
      <img
        src={`data:image/jpeg;base64,${imagem.jpeg}`}
        alt=""
        draggable={false}
        className="size-full select-none object-contain"
      />
    </div>
  );
}
