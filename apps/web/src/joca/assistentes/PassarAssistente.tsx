// Joca Studio — passar um assistente para outro computador ligado, e dizer quando as rotinas estão paradas
// porque saiu ou chegou. Um botão liga-as; nunca ficam dois a correr as mesmas.
import { moveAssistant, turnOnHere } from "@t3tools/client-runtime/state/joca-passar";
import type { EnvironmentId, JocaAssistantMove } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../../components/ui/alert";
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
import { Radio, RadioGroup } from "../../components/ui/radio-group";
import { Spinner } from "../../components/ui/spinner";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { useListaDosAssistentes, usePodeGerir } from "./dados";
import type { AssistenteNaLista } from "./lista";
import {
  lerPassagem,
  ligarAsRotinas,
  pararAsRotinas,
  receber,
  sair,
  useAvisoDoQueFicou,
  useTextoDoQueFicou,
} from "./passar";

/** Where it went or came from, read off the machine it lives on. */
export function usePassagem({ assistente, environmentId, ligada }: AssistenteNaLista) {
  // A move made from another device shows here too: the list already says it.
  // Its confirmation too, which changes only `unconfirmed`.
  const mudou =
    assistente.moved === undefined
      ? null
      : `${assistente.moved.kind}:${assistente.moved.unconfirmed === true}`;
  const [lida, setLida] = useState<{
    readonly mudou: typeof mudou;
    readonly move: JocaAssistantMove | null;
  } | null>(null);
  const recarregar = () =>
    void lerPassagem(environmentId, assistente.id).then((resultado) => {
      if (resultado._tag === "Success") setLida({ mudou, move: resultado.value.move });
    });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the move from the machine when the page opens and when it changes there
  useEffect(() => {
    let atual = true;
    if (!ligada) return;
    void lerPassagem(environmentId, assistente.id).then((resultado) => {
      if (atual && resultado._tag === "Success") setLida({ mudou, move: resultado.value.move });
    });
    return () => {
      atual = false;
    };
  }, [environmentId, assistente.id, ligada, mudou]);
  return { passagem: lida?.move ?? null, recarregar };
}

export type Passagem = ReturnType<typeof usePassagem>;

/** The routines are stopped here because the assistant left, or arrived: one button turns them on. */
export function AvisoDaPassagem(props: {
  readonly item: AssistenteNaLista;
  readonly passagem: Passagem;
}) {
  const gt = useGT();
  const { assistente, environmentId } = props.item;
  const podeGerir = usePodeGerir(environmentId);
  const { maquinas } = useListaDosAssistentes();
  const [ocupado, setOcupado] = useState(false);
  /** Answers the question «turn on without reaching the other computer?», while it is open. */
  const [responder, setResponder] = useState<((sim: boolean) => void) | null>(null);
  const { passagem } = props.passagem;
  if (passagem === null) return null;
  const outra = maquinas.find(
    (maquina) => maquina.environmentId === passagem.environmentId && maquina.pronta,
  );

  const ligar = async () => {
    setOcupado(true);
    const resultado = await turnOnHere({
      stopThere:
        outra === undefined
          ? null
          : () =>
              pararAsRotinas(outra.environmentId, {
                assistantId: assistente.id,
                toMachine: props.item.maquina,
                toEnvironmentId: environmentId,
              }),
      confirmAlone: () =>
        new Promise((resolve) => {
          setResponder(() => (sim: boolean) => {
            setResponder(null);
            resolve(sim);
          });
        }),
      startHere: () => ligarAsRotinas(environmentId, assistente.id),
    });
    setOcupado(false);
    if (resultado._tag === "Cancelled") return;
    if (resultado._tag === "Failed") {
      avisarSeFalhou(gt`The routines weren't turned on`, {
        _tag: "Failure",
        error:
          resultado.at === "there"
            ? gt`They couldn't be stopped on ${{ machine: passagem.machine }}. ${{ reason: resultado.error }}`
            : resultado.error,
      });
    }
    props.passagem.recarregar();
  };

  return (
    <>
      <Alert variant="warning">
        <AlertTitle>
          {passagem.unreadable === true
            ? gt`Stopped here`
            : passagem.unconfirmed === true
              ? gt`We don't know if it arrived on ${{ machine: passagem.machine }}`
              : passagem.kind === "left"
                ? gt`Moved to ${{ machine: passagem.machine }}`
                : gt`Came from ${{ machine: passagem.machine }}`}
        </AlertTitle>
        <AlertDescription>
          {passagem.unreadable === true
            ? gt`The note that says where it moved can't be read, so it takes no messages and runs nothing here. Turn it on only if it is not working on another computer, then check its routines.`
            : passagem.unconfirmed === true
              ? gt`It stays stopped here, with no messages and no routines. Check on ${{ machine: passagem.machine }}: if it is not there, turn it on here.`
              : passagem.closed === true
                ? gt`It takes no messages and runs nothing here until you turn it on. Turn it on only if it is not working on the other computer.`
                : gt`Its routines and alarms are stopped here. The other computer may be running them: turn them on only if it is not.`}
        </AlertDescription>
        <AlertAction>
          <Button
            size="sm"
            variant="outline"
            disabled={ocupado || !podeGerir}
            onClick={() => void ligar()}
          >
            {gt`Turn on here`}
          </Button>
        </AlertAction>
      </Alert>
      {responder === null ? null : (
        <AlertDialog open onOpenChange={(aberto) => (aberto ? undefined : responder(false))}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Turn on here?`}</AlertDialogTitle>
              <AlertDialogDescription>
                {passagem.unreadable === true
                  ? gt`It is not known which computer it moved to. If it is on there, the two computers may do the same work.`
                  : gt`${{ machine: passagem.machine }} can't be reached. If it is on, the two computers may do the same work.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button type="button" variant="outline" />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <Button type="button" onClick={() => responder(true)}>
                <T>Turn on here</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </>
  );
}

export function SeccaoDePassar(props: {
  readonly item: AssistenteNaLista;
  readonly passagem: Passagem;
}) {
  const gt = useGT();
  const { assistente, environmentId, ligada } = props.item;
  const podeGerir = usePodeGerir(environmentId);
  const [aPassar, setAPassar] = useState(false);
  const destinos = useListaDosAssistentes().maquinas.filter(
    (maquina) => maquina.environmentId !== environmentId && maquina.pronta,
  );
  return (
    <>
      <SettingsSection title={<T>Another computer</T>}>
        <SettingsRow
          title={gt`Move to another computer`}
          description={gt`It takes its instructions, memory, routines and chat. What you allowed it to do stays here.`}
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={
                !ligada ||
                !podeGerir ||
                assistente.state !== "ready" ||
                assistente.moved !== undefined
              }
              onClick={() => setAPassar(true)}
            >
              {gt`Move…`}
            </Button>
          }
        />
      </SettingsSection>
      {aPassar ? (
        <DialogoPassar
          nome={assistente.name}
          destinos={destinos}
          mover={(destino) => moverPara(props.item, destino)}
          onFechar={() => setAPassar(false)}
          onPassou={() => {
            setAPassar(false);
            props.passagem.recarregar();
          }}
          onFalhou={props.passagem.recarregar}
        />
      ) : null}
    </>
  );
}

type Destino = { readonly environmentId: EnvironmentId; readonly label: string };

const moverPara = ({ assistente, environmentId }: AssistenteNaLista, destino: Destino) =>
  moveAssistant({
    there: () => lerPassagem(destino.environmentId, assistente.id),
    here: () => lerPassagem(environmentId, assistente.id),
    leave: () =>
      sair(environmentId, {
        assistantId: assistente.id,
        toMachine: destino.label,
        toEnvironmentId: destino.environmentId,
      }),
    receive: (pacote) => receber(destino.environmentId, pacote),
    closeHere: () =>
      pararAsRotinas(environmentId, {
        assistantId: assistente.id,
        toMachine: destino.label,
        toEnvironmentId: destino.environmentId,
      }),
    startThere: () => ligarAsRotinas(destino.environmentId, assistente.id),
    startHere: () => ligarAsRotinas(environmentId, assistente.id),
  });

export function DialogoPassar(props: {
  readonly nome: string;
  readonly destinos: ReadonlyArray<Destino>;
  readonly mover: (destino: Destino) => ReturnType<typeof moveAssistant>;
  readonly onFechar: () => void;
  readonly onPassou: () => void;
  /** The notice on the page may have to show even when the move failed. */
  readonly onFalhou: () => void;
}) {
  const gt = useGT();
  const { destinos } = props;
  const [escolhida, setEscolhida] = useState<EnvironmentId | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  /** Trying again can't work, and its answer would take the warning's place. */
  const [podeTerChegado, setPodeTerChegado] = useState(false);
  const avisarDoQueFicou = useAvisoDoQueFicou();
  const textoDoQueFicou = useTextoDoQueFicou();
  const destino =
    destinos.find((maquina) => maquina.environmentId === escolhida) ?? destinos[0] ?? null;

  const passar = async () => {
    if (destino === null) return;
    setOcupado(true);
    setFalha(null);
    const resultado = await props.mover(destino);
    setOcupado(false);
    if (resultado._tag === "Failed") {
      props.onFalhou();
      const erro = resultado.mayBeThere
        ? gt`${{ reason: resultado.error }} It may have arrived on ${{ machine: destino.label }}, so it stays stopped here: it takes no messages and runs no routines. Check there before turning it on.`
        : resultado.stillStopped
          ? gt`${{ reason: resultado.error }} It stays stopped here, with no messages and no routines: turn it on from this page.`
          : resultado.error;
      setPodeTerChegado(resultado.mayBeThere);
      // Said in the dialog, which stays open: a toast would sit behind it.
      return setFalha(
        [
          erro,
          resultado.chatUnconfirmed ? gt`I couldn't confirm that the whole chat arrived.` : null,
          resultado.leftOut === undefined ? null : textoDoQueFicou(resultado.leftOut),
        ]
          .filter((parte) => parte !== null)
          .join(" "),
      );
    }
    if (resultado.stoppedThere) {
      avisarSeFalhou(gt`It arrived, but it is stopped`, {
        _tag: "Failure",
        error: gt`It takes no messages and runs no routines yet, there or here. Turn it on from its page on ${{ machine: destino.label }}.`,
      });
    } else if (resultado.routinesOff) {
      avisarSeFalhou(gt`Moved, with routines still stopped`, {
        _tag: "Failure",
        error: gt`Turn them on from its page on ${{ machine: destino.label }}.`,
      });
    }
    avisarDoQueFicou(resultado.leftOut, resultado.chatUnconfirmed);
    props.onPassou();
  };

  return (
    <AlertDialog open onOpenChange={(aberto) => (aberto || ocupado ? undefined : props.onFechar())}>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Move ${{ name: props.nome }} to another computer`}</AlertDialogTitle>
          <AlertDialogDescription>
            {destinos.length === 0
              ? gt`No other computer is connected. Connect it first, or bring the assistant out of a backup there.`
              : gt`It stops here before anything is sent. Once it arrives and starts there, the one here stays stopped, marked as moved. Nothing is deleted, and you can turn it on again.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex flex-col gap-3 px-6 pb-4">
          {destinos.length === 0 ? null : (
            <RadioGroup
              value={destino?.environmentId ?? ""}
              disabled={ocupado}
              aria-label={gt`Computers`}
              onValueChange={(valor) => setEscolhida(valor as EnvironmentId)}
            >
              {destinos.map((maquina) => (
                <label key={maquina.environmentId} className="flex items-center gap-2 text-sm">
                  <Radio value={maquina.environmentId} />
                  <span data-joca-sem-traducao>{maquina.label}</span>
                </label>
              ))}
            </RadioGroup>
          )}
          {falha === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {falha}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button type="button" variant="outline" disabled={ocupado} />}>
            <T>Cancel</T>
          </AlertDialogClose>
          <Button
            type="button"
            disabled={ocupado || destino === null || podeTerChegado}
            onClick={() => void passar()}
          >
            {ocupado ? <Spinner /> : null}
            <T>Move</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
