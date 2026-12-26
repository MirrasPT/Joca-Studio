// Joca Studio — cópias de segurança no telemóvel: em que ponto estão, fazer uma já, a diária, onde ficam e «Já
// tenho uma cópia». A pasta é da máquina do cofre, não do telemóvel.
import { backupHealth } from "@t3tools/client-runtime/state/joca-cofre";
import type { EnvironmentId, JocaBackupPlace, JocaBackupStatus } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";

import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { uuidv4 } from "../../lib/uuid";
import { FolhaPassar } from "../assistentes/FolhaPassar";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { formatarQuando } from "../avisos/logica";
import type { Resultado } from "../avisos/rpc";
import { FolhaRepor } from "./FolhaRepor";
import { FolhaTamanho } from "./FolhaTamanho";
import { ERROS_DA_COPIA } from "./rotulos";
import { configurarCopias, fazerCopia, lerCopias } from "./rpc";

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

export function SeccaoCopias(props: {
  readonly ambiente: EnvironmentId;
  readonly onReposta: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { ambiente } = props;
  const ligadas = useLinkedEnvironments(ambiente);
  const [{ copias, lidoEm, erro }, setLidas] = useState<Lidas>({
    copias: null,
    lidoEm: 0,
    erro: null,
  });
  const [aCorrer, setACorrer] = useState(false);
  const [folha, setFolha] = useState<"lugar" | "repor" | "tamanho" | "passar" | null>(null);

  const mostrar = (resultado: Resultado<JocaBackupStatus>) => setLidas(juntar(resultado));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the backups' state from the vault machine when the screen opens
  useEffect(() => {
    let atual = true;
    void lerCopias(ambiente).then((resultado) => {
      if (atual) setLidas(juntar(resultado));
    });
    return () => {
      atual = false;
    };
  }, [ambiente]);

  if (copias === null) {
    return erro === null ? null : (
      <ListSection title={gt`Backups`} problem={erro}>
        <ListActionRow
          label={gt`Try again`}
          onPress={() => void lerCopias(ambiente).then(mostrar)}
        />
      </ListSection>
    );
  }
  const configurar = (input: Parameters<typeof configurarCopias>[1]) =>
    configurarCopias(ambiente, input).then(mostrar);
  const correr = async () => {
    setACorrer(true);
    mostrar(await fazerCopia(ambiente, uuidv4()));
    setACorrer(false);
  };
  const saude = backupHealth(copias, lidoEm);
  const { destination } = copias;
  const descricao =
    saude === "off"
      ? gt`Choose where to keep the backups.`
      : saude === "failed"
        ? messages(ERROS_DA_COPIA[copias.run?.errorCode ?? "failed"])
        : saude === "never"
          ? gt`No backup yet.`
          : saude === "late"
            ? gt`No backup in over two days.`
            : copias.lastSuccessAt === null
              ? gt`Making a backup…`
              : gt`Last good backup: ${{ date: formatarQuando(copias.lastSuccessAt) }}.`;
  return (
    <>
      <ListSection
        title={gt`Backups`}
        problem={erro ?? undefined}
        separated
        footer={
          copias.restartPending
            ? gt`Restart the app on that computer to finish restoring. Until then it takes no new messages, chats or routines, because they would be lost.`
            : copias.restoreFailed
              ? gt`The backup could not be put in place. The notice in the bell says what stayed as it was.`
              : gt`Always encrypted. Pick another disk, a Google Drive folder or another machine, so they survive if this one breaks.`
        }
      >
        <ListActionRow
          label={gt`Backup now`}
          description={descricao}
          loading={aCorrer || saude === "running"}
          disabled={destination === null}
          onPress={() => setFolha("tamanho")}
        />
        <ListRow
          label={gt`Where to keep them`}
          description={
            destination === null
              ? gt`Not chosen yet`
              : (destination.folderRef ??
                ligadas.get(destination.environmentId) ??
                gt`Another machine`)
          }
          onPress={() => setFolha("lugar")}
        />
        <ListToggleRow
          label={gt`Daily backup`}
          description={gt`Made once a day while the app is open. You get a notice if it fails.`}
          value={copias.daily}
          onValueChange={(daily) => void configurar({ daily })}
        />
        <ListRow label={gt`I already have a backup`} onPress={() => setFolha("repor")} />
        <ListRow label={gt`Move an assistant`} onPress={() => setFolha("passar")} />
      </ListSection>
      {folha === "lugar" ? (
        <FolhaDoLugar
          ambiente={ambiente}
          copias={copias}
          onFechar={() => setFolha(null)}
          onGuardar={async (input) => {
            const resultado = await configurarCopias(ambiente, input);
            if (resultado._tag === "Failure") return resultado.error;
            mostrar(resultado);
            setFolha(null);
            return null;
          }}
        />
      ) : null}
      {folha === "tamanho" ? (
        <FolhaTamanho
          ambiente={ambiente}
          onFechar={() => setFolha(null)}
          onFazer={() => {
            setFolha(null);
            void correr();
          }}
        />
      ) : null}
      {folha === "passar" ? <FolhaPassar onFechar={() => setFolha(null)} /> : null}
      {folha === "repor" ? (
        <FolhaRepor
          ambiente={ambiente}
          inicial={destination}
          onFechar={() => setFolha(null)}
          onReposta={() => {
            void lerCopias(ambiente).then(mostrar);
            props.onReposta();
          }}
        />
      ) : null}
    </>
  );
}

/** «A folder on that computer» or a machine linked to it. */
export function EscolhaDoLugar(props: {
  readonly ambiente: EnvironmentId;
  readonly lugar: JocaBackupPlace;
  readonly disabled: boolean;
  readonly onMudar: (lugar: JocaBackupPlace) => void;
}) {
  const gt = useGT();
  const { ambiente, lugar } = props;
  const ligadas = useLinkedEnvironments(ambiente);
  const pasta = lugar.environmentId === ambiente;
  return (
    <>
      <ListSection separated>
        <ListChoiceRow
          label={gt`A folder on the vault computer`}
          selected={pasta}
          disabled={props.disabled}
          onPress={() => props.onMudar({ environmentId: ambiente, folderRef: "" })}
        />
        {[...ligadas].map(([id, nome]) => (
          <ListChoiceRow
            key={id}
            label={nome}
            selected={lugar.environmentId === id}
            disabled={props.disabled}
            onPress={() => props.onMudar({ environmentId: id, folderRef: null })}
          />
        ))}
      </ListSection>
      {pasta ? (
        <ListSection footer={gt`The folder must already exist.`}>
          <ListInputRow
            label={gt`Folder`}
            value={lugar.folderRef ?? ""}
            keyboard="verbatim"
            disabled={props.disabled}
            onChangeText={(folderRef) => props.onMudar({ environmentId: ambiente, folderRef })}
          />
        </ListSection>
      ) : null}
    </>
  );
}

function FolhaDoLugar(props: {
  readonly ambiente: EnvironmentId;
  readonly copias: JocaBackupStatus;
  readonly onFechar: () => void;
  readonly onGuardar: (input: Parameters<typeof configurarCopias>[1]) => Promise<string | null>;
}) {
  const gt = useGT();
  const [lugar, setLugar] = useState<JocaBackupPlace>(
    props.copias.destination ?? { environmentId: props.ambiente, folderRef: "" },
  );
  const [keep, setKeep] = useState(props.copias.keep);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  return (
    <Sheet
      title={gt`Where to keep them`}
      fullHeight
      onClose={props.onFechar}
      dismissDisabled={ocupado}
      confirm={{
        label: gt`Save`,
        loading: ocupado,
        disabled: lugar.folderRef?.trim() === "",
        onPress: async () => {
          setOcupado(true);
          setErro(
            await props.onGuardar({
              destination: { ...lugar, folderRef: lugar.folderRef?.trim() ?? null },
              keep,
            }),
          );
          setOcupado(false);
        },
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}
      >
        <EscolhaDoLugar
          ambiente={props.ambiente}
          lugar={lugar}
          disabled={ocupado}
          onMudar={setLugar}
        />
        <ListSection
          title={gt`Backups to keep`}
          problem={erro ?? undefined}
          footer={gt`Older ones from this machine are deleted after a new one is ready.`}
          separated
        >
          {QUANTAS.map((quantas) => (
            <ListChoiceRow
              key={quantas}
              label={String(quantas)}
              selected={keep === quantas}
              disabled={ocupado}
              onPress={() => setKeep(quantas)}
            />
          ))}
        </ListSection>
      </SheetScrollView>
    </Sheet>
  );
}
