// Joca Studio — entre repor uma cópia e reiniciar: uma faixa no fundo de todos os ecrãs, que não se fecha, com o
// botão que reinicia (onde a app não se pode reiniciar a si própria, o que fazer) e o que desiste de repor.
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { restoresWaiting } from "@t3tools/client-runtime/state/joca-cofre";
import { useGT } from "gt-react";
import { useState } from "react";

import { Alert, AlertAction, AlertDescription, AlertTitle } from "~/components/ui/alert";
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
import { toastManager } from "~/components/ui/toast";
import { observeResize } from "~/lib/observeResize";
import { environmentSummaries } from "~/state/presentation";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { environmentServerConfigsAtom } from "~/state/server";

import { desistirDaReposicao, podeDesistirDaReposicao } from "../cofre/rpc";
import { textoDoEcra } from "~/joca/i18n/texto";

/** The screens' heights leave this much room at the bottom (`index.css`). */
const reservarFaixa = (faixa: HTMLDivElement | null) => {
  if (faixa === null) return;
  const raiz = faixa.ownerDocument.documentElement;
  const medir = () => raiz.style.setProperty("--joca-faixa-de-reinicio", `${faixa.offsetHeight}px`);
  medir();
  raiz.dataset.jocaFaixaDeReinicio = "";
  const parar = observeResize(faixa, medir);
  return () => {
    parar();
    delete raiz.dataset.jocaFaixaDeReinicio;
    raiz.style.removeProperty("--joca-faixa-de-reinicio");
  };
};

export function AvisoDeReinicio() {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const ligadas = useAtomValue(environmentSummaries.connectedEnvironmentIdsAtom);
  const primaria = useAtomValue(primaryEnvironmentIdAtom);
  const paradas = restoresWaiting(configs, ligadas).map(
    ({ environment, environmentId, keptIn }) => ({
      environmentId,
      maquina: environment.label,
      pasta: keptIn,
      nestaApp:
        environmentId === primaria &&
        environment.capabilities.serverSelfUpdate === "desktop-managed",
    }),
  );
  return paradas.length === 0 ? null : (
    <FaixaDeReinicio
      maquinas={paradas}
      reiniciarApp={window.desktopBridge?.relaunchApp}
      desistir={desistirDaReposicao}
      podeDesistir={podeDesistirDaReposicao}
    />
  );
}

export function FaixaDeReinicio(props: {
  /** Only the desktop app can. */
  readonly reiniciarApp: (() => Promise<void>) | undefined;
  readonly desistir: typeof desistirDaReposicao;
  readonly podeDesistir: typeof podeDesistirDaReposicao;
  readonly maquinas: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly maquina: string;
    /** Where what was there before the restore will be. */
    readonly pasta: string;
    /** This app runs that server, so restarting the app restarts it. */
    readonly nestaApp: boolean;
  }>;
}) {
  const gt = useGT();
  const [aReiniciar, setAReiniciar] = useState(false);
  const { reiniciarApp } = props;
  const reiniciar = async () => {
    setAReiniciar(true);
    try {
      await reiniciarApp?.();
    } catch {
      setAReiniciar(false);
      toastManager.add({
        type: "error",
        title: gt`Couldn't restart the app`,
        description: gt`Close it and open it again.`,
      });
    }
  };
  return (
    <div
      ref={reservarFaixa}
      className="fixed inset-x-0 bottom-0 z-40 flex flex-col gap-2 bg-background px-3 py-2"
    >
      {props.maquinas.map(({ environmentId, maquina, nestaApp, pasta }) => {
        const comBotao = nestaApp && reiniciarApp !== undefined;
        return (
          <Alert key={environmentId} variant="warning" size="compact">
            <AlertTitle>
              {comBotao
                ? gt`Restart the app to finish restoring the backup`
                : gt`Restart the app on ${{ machine: maquina }} to finish restoring the backup`}
            </AlertTitle>
            <AlertDescription>
              <span>
                {gt`Until then it takes no new messages, chats or routines, because they would be lost.`}
                {comBotao
                  ? null
                  : ` ${gt`On that computer, quit the app and open it again. If it runs there as a server, restart the server.`}`}
              </span>
              <span className="break-all">
                {gt`What was there before the restore will be kept in: ${{ folder: pasta }}`}
              </span>
            </AlertDescription>
            <AlertAction>
              <BotaoDesistir
                environmentId={environmentId}
                disabled={aReiniciar}
                desistir={props.desistir}
                podeDesistir={props.podeDesistir}
              />
              {comBotao ? (
                <Button size="sm" disabled={aReiniciar} onClick={() => void reiniciar()}>
                  {aReiniciar ? gt`Restarting…` : gt`Restart now`}
                </Button>
              ) : null}
            </AlertAction>
          </Alert>
        );
      })}
    </div>
  );
}

function BotaoDesistir(props: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly desistir: typeof desistirDaReposicao;
  readonly podeDesistir: typeof podeDesistirDaReposicao;
}) {
  const gt = useGT();
  const pode = useAtomValue(props.podeDesistir(props.environmentId));
  const [aberto, setAberto] = useState(false);
  const [aDesistir, setADesistir] = useState(false);
  const desistir = async () => {
    setAberto(false);
    setADesistir(true);
    // On success the machine says it waits no more, and the strip goes.
    const resultado = await props.desistir(props.environmentId);
    setADesistir(false);
    if (resultado._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't give up the restore`,
        description: textoDoEcra(resultado.error),
      });
    }
  };
  return pode ? (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={props.disabled || aDesistir}
        onClick={() => setAberto(true)}
      >{gt`Give up this restore`}</Button>
      <AlertDialog open={aberto} onOpenChange={setAberto}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Give up this restore?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Nothing from the backup goes in, and everything stays as it was before. The backup is not deleted: you can restore it later.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
            <Button onClick={() => void desistir()}>{gt`Give up this restore`}</Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  ) : null;
}
