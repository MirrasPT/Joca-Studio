// Joca Studio — cópias de segurança: para onde vão, a diária, fazer uma já e «Já tenho uma cópia».
import { useAtomValue } from "@effect/atom-react";
import { backupHealth, JOCA_BACKUP_ERRORS } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaBackupStatus } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Dialog } from "~/components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { randomUUID } from "~/lib/utils";
import { useLinkedEnvironments } from "~/state/peerLinks";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { avisarSeFalhou, type Resultado } from "../assistente/avisos/rpc";
import { FolderField } from "../sidebar/FolderField";
import { dataCurta } from "./datas";
import { DialogoRepor } from "./Repor";
import { DialogoTamanho } from "./Tamanho";
import { configurarCopias, fazerCopia, lerCopias } from "./rpc";

const PASTA = "folder";
const QUANTAS = [3, 7, 14, 30];

interface Lidas {
  readonly copias: JocaBackupStatus | null;
  readonly lidoEm: number;
  readonly erro: string | null;
}
/** A failed read keeps what was already on screen. */
const juntar =
  (resultado: Resultado<JocaBackupStatus>) =>
  (antes: Lidas): Lidas =>
    resultado._tag === "Success"
      ? { copias: resultado.value, lidoEm: Date.now(), erro: null }
      : { ...antes, erro: resultado.error };

export function LinhasDasCopias(props: {
  readonly podeMudar: boolean;
  readonly onReposta: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const [{ copias, lidoEm, erro }, setLidas] = useState<Lidas>({
    copias: null,
    lidoEm: 0,
    erro: null,
  });
  const [aCorrer, setACorrer] = useState(false);
  const [aConfirmar, setAConfirmar] = useState(false);
  const [aRepor, setARepor] = useState(false);

  const mostrar = (resultado: Resultado<JocaBackupStatus>) => setLidas(juntar(resultado));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the backups' state from the server when the page opens
  useEffect(() => {
    let atual = true;
    void lerCopias().then((resultado) => {
      if (atual) setLidas(juntar(resultado));
    });
    return () => {
      atual = false;
    };
  }, []);

  if (environmentId === null) return null;
  if (copias === null) {
    return <SettingsRow title={gt`Backups`} description={erro ?? gt`Loading…`} />;
  }
  const configurar = async (input: Parameters<typeof configurarCopias>[0]) => {
    const resultado = await configurarCopias(input);
    if (avisarSeFalhou(gt`Couldn't save the change`, resultado)) mostrar(resultado);
  };
  const correr = async () => {
    setACorrer(true);
    const resultado = await fazerCopia(randomUUID());
    setACorrer(false);
    if (avisarSeFalhou(gt`The backup wasn’t made`, resultado)) mostrar(resultado);
  };
  const saude = backupHealth(copias, lidoEm);
  const ultima =
    copias.lastSuccessAt === null
      ? gt`No backup yet.`
      : gt`Last good backup: ${{ date: dataCurta(copias.lastSuccessAt) }}.`;
  const descricao =
    aCorrer || saude === "running"
      ? gt`Making a backup…`
      : saude === "off"
        ? gt`Choose where to keep the backups.`
        : saude === "failed"
          ? m(JOCA_BACKUP_ERRORS[copias.run?.errorCode ?? "failed"])
          : saude === "late"
            ? gt`No backup in over two days.`
            : ultima;

  return (
    <>
      <OndeFicam
        key={`${copias.destination?.environmentId}:${copias.destination?.folderRef}`}
        environmentId={environmentId}
        copias={copias}
        podeMudar={props.podeMudar}
        onEscolher={(destination) => void configurar({ destination })}
      />
      <SettingsRow
        title={gt`Backup now`}
        description={
          <span className="flex flex-col">
            <span>{descricao}</span>
            {saude === "failed" || saude === "late" ? <span>{ultima}</span> : null}
          </span>
        }
        control={
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={!props.podeMudar || aCorrer || copias.destination === null}
            onClick={() => setAConfirmar(true)}
          >
            {gt`Back up`}
          </Button>
        }
      />
      <SettingsRow
        title={gt`Daily backup`}
        description={gt`Made once a day while the app is open. You get a notice if it fails.`}
        control={
          <Switch
            aria-label={gt`Daily backup`}
            checked={copias.daily}
            disabled={!props.podeMudar}
            onCheckedChange={(daily) => void configurar({ daily })}
          />
        }
      />
      <SettingsRow
        title={gt`Backups to keep`}
        description={gt`Older ones from this machine are deleted after a new one is ready.`}
        control={
          <Select
            value={String(copias.keep)}
            disabled={!props.podeMudar}
            onValueChange={(valor) => void configurar({ keep: Number(valor) })}
          >
            <SelectTrigger size="sm" className="w-24" aria-label={gt`Backups to keep`}>
              <SelectValue>{String(copias.keep)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {QUANTAS.map((quantas) => (
                <SelectItem key={quantas} hideIndicator value={String(quantas)}>
                  {String(quantas)}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`I already have a backup`}
        description={
          copias.restartPending
            ? gt`Restart the app to see the restored conversations.`
            : copias.restoreFailed
              ? gt`The backup could not be put in place. The notice in the bell says what stayed as it was.`
              : gt`Get everything back on this machine with your recovery phrase.`
        }
        control={
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={!props.podeMudar}
            onClick={() => setARepor(true)}
          >
            {gt`Restore`}
          </Button>
        }
      />
      <Dialog open={aConfirmar} onOpenChange={setAConfirmar}>
        {aConfirmar ? (
          <DialogoTamanho
            onFechar={() => setAConfirmar(false)}
            onFazer={() => {
              setAConfirmar(false);
              void correr();
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={aRepor} onOpenChange={setARepor}>
        {aRepor ? (
          <DialogoRepor
            environmentId={environmentId}
            inicial={copias.destination}
            onFechar={() => setARepor(false)}
            onReposta={() => {
              void lerCopias().then(mostrar);
              props.onReposta();
            }}
          />
        ) : null}
      </Dialog>
    </>
  );
}

/** «A folder on this computer» or a linked machine. */
export function EscolhaDoLugar(props: {
  readonly environmentId: EnvironmentId;
  readonly valor: EnvironmentId | null;
  readonly disabled: boolean;
  readonly onEscolher: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const ligadas = useLinkedEnvironments(props.environmentId);
  const nome = (id: string | null) =>
    id === null || id === props.environmentId
      ? gt`A folder on this computer`
      : ([...ligadas].find(([ligada]) => ligada === id)?.[1] ?? id);
  return (
    <Select
      value={props.valor ?? PASTA}
      disabled={props.disabled}
      onValueChange={(novo) =>
        props.onEscolher([...ligadas.keys()].find((id) => id === novo) ?? props.environmentId)
      }
    >
      <SelectTrigger size="sm" className="w-full sm:w-64" aria-label={gt`Where to keep them`}>
        <SelectValue data-joca-sem-traducao>{nome(props.valor)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="end" alignItemWithTrigger={false}>
        <SelectItem hideIndicator value={props.environmentId}>
          {gt`A folder on this computer`}
        </SelectItem>
        {[...ligadas].map(([id, rotulo]) => (
          <SelectItem key={id} hideIndicator value={id}>
            {rotulo}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function OndeFicam(props: {
  readonly environmentId: EnvironmentId;
  readonly copias: JocaBackupStatus;
  readonly podeMudar: boolean;
  readonly onEscolher: (destino: JocaBackupStatus["destination"]) => void;
}) {
  const gt = useGT();
  const { destination } = props.copias;
  const [lugar, setLugar] = useState(destination?.environmentId ?? props.environmentId);
  const [pasta, setPasta] = useState(destination?.folderRef ?? "");
  const nesta = lugar === props.environmentId;
  return (
    <SettingsRow
      title={gt`Where to keep them`}
      description={gt`Always encrypted. Pick another disk, a Google Drive folder or another machine, so they survive if this one breaks.`}
      control={
        <EscolhaDoLugar
          environmentId={props.environmentId}
          valor={lugar}
          disabled={!props.podeMudar}
          onEscolher={(novo) => {
            setLugar(novo);
            if (novo !== props.environmentId) {
              props.onEscolher({ environmentId: novo, folderRef: null });
            }
          }}
        />
      }
    >
      {nesta ? (
        <div className="flex flex-col items-start gap-2 pt-2">
          <div className="w-full">
            <FolderField
              value={pasta}
              onChange={setPasta}
              hint={gt`The folder must already exist.`}
            />
          </div>
          {pasta.trim() === "" || pasta.trim() === destination?.folderRef ? null : (
            <Button
              size="sm"
              type="button"
              disabled={!props.podeMudar}
              onClick={() =>
                props.onEscolher({ environmentId: props.environmentId, folderRef: pasta.trim() })
              }
            >
              {gt`Use this folder`}
            </Button>
          )}
        </div>
      ) : null}
    </SettingsRow>
  );
}
