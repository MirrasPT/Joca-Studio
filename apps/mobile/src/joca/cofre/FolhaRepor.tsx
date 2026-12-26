// Joca Studio — «Já tenho uma cópia» no telemóvel: onde está, qual é, a frase, o que traz e só então repor na
// máquina do cofre. Até ao último toque nada muda lá.
import { JOCA_BACKUP_LEFT_OUT, JOCA_BACKUP_NEVER } from "@t3tools/client-runtime/state/joca-passar";
import type {
  JocaAssistantsInBackupResult,
  EnvironmentId,
  JocaBackupCopy,
  JocaBackupOpened,
  JocaBackupPlace,
  JocaBackupRestored,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { uuidv4 } from "../../lib/uuid";
import { assistentesNaCopia, trazerDaCopia, useOQueFicou } from "../assistentes/passar";
import { formatarQuando } from "../avisos/logica";
import { jocaTexto_t } from "../i18n/texto";
import { comProva } from "./prova";
import { nomeDaSeccao } from "./rotulos";
import { abrirCopia, largarCopia, listarCopias, reporCopia } from "./rpc";
import { EscolhaDoLugar } from "./SeccaoCopias";

type Passo =
  | { readonly tipo: "lugar" }
  | { readonly tipo: "copias"; readonly copias: ReadonlyArray<JocaBackupCopy> }
  | { readonly tipo: "aberta"; readonly copia: JocaBackupCopy; readonly aberta: JocaBackupOpened }
  | {
      readonly tipo: "assistentes";
      readonly aberta: JocaBackupOpened;
      readonly assistentes: JocaAssistantsInBackupResult["assistants"];
    }
  | { readonly tipo: "reposta"; readonly reposta: JocaBackupRestored };

export function FolhaRepor(props: {
  readonly ambiente: EnvironmentId;
  readonly inicial: JocaBackupPlace | null;
  readonly onFechar: () => void;
  readonly onReposta: () => void;
}) {
  const gt = useGT();
  const oQueFicou = useOQueFicou();
  const messages = useMessages();
  const { ambiente } = props;
  const [lugar, setLugar] = useState<JocaBackupPlace>(
    props.inicial ?? { environmentId: ambiente, folderRef: "" },
  );
  const [passo, setPasso] = useState<Passo>({ tipo: "lugar" });
  const [escolhida, setEscolhida] = useState("");
  const [frase, setFrase] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const porLargar = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closing half way tells the vault machine to forget the open backup
  useEffect(
    () => () => {
      if (porLargar.current !== null) void largarCopia(ambiente, porLargar.current);
    },
    [ambiente],
  );

  const procurar = async () => {
    const resultado = await listarCopias(ambiente, {
      ...lugar,
      folderRef: lugar.folderRef?.trim() ?? null,
    });
    if (resultado._tag === "Failure") return resultado.error;
    const { copies } = resultado.value;
    if (copies.length === 0) return gt`There are no backups there.`;
    setEscolhida(copies[0]!.ref.name);
    setPasso({ tipo: "copias", copias: copies });
    return null;
  };
  const abrir = async (copias: ReadonlyArray<JocaBackupCopy>) => {
    const copia = copias.find(({ ref }) => ref.name === escolhida);
    if (copia === undefined) return null;
    const requestId = uuidv4();
    const resultado = await abrirCopia(ambiente, {
      backupRef: copia.ref,
      requestId,
      phrase: frase,
    });
    if (resultado._tag === "Failure") return resultado.error;
    porLargar.current = requestId;
    setFrase("");
    setPasso({ tipo: "aberta", copia, aberta: resultado.value });
    return null;
  };
  const repor = async ({ copia, aberta }: Extract<Passo, { tipo: "aberta" }>) => {
    const pedido = { backupRef: copia.ref, requestId: aberta.requestId, replace: true };
    const resultado = aberta.needsProof
      ? await comProva(ambiente, "restore", aberta.requestId, (proof) =>
          reporCopia(ambiente, { ...pedido, proof }),
        )
      : await reporCopia(ambiente, pedido);
    if (resultado._tag === "Failure") return resultado.error;
    porLargar.current = null;
    setPasso({ tipo: "reposta", reposta: resultado.value });
    props.onReposta();
    return null;
  };
  const comErro = async (tarefa: () => Promise<string | null>) => {
    setOcupado(true);
    setErro(null);
    setErro(await tarefa());
    setOcupado(false);
  };
  const escolherAssistente = async ({ aberta }: Extract<Passo, { tipo: "aberta" }>) => {
    const resultado = await assistentesNaCopia(ambiente, aberta.requestId);
    if (resultado._tag === "Failure") return resultado.error;
    setPasso({ tipo: "assistentes", aberta, assistentes: resultado.value.assistants });
    return null;
  };
  const trazer = async (
    atual: Extract<Passo, { tipo: "assistentes" }>,
    assistente: JocaAssistantsInBackupResult["assistants"][number],
  ) => {
    const resultado = await trazerDaCopia(ambiente, atual.aberta.requestId, assistente.id);
    if (resultado._tag === "Failure") return resultado.error;
    const ficou = oQueFicou(resultado.value.leftOut);
    if (ficou !== null) Dialog.alert(gt`Part of the chat stayed behind`, ficou);
    setPasso({
      ...atual,
      assistentes: atual.assistentes.map((item) =>
        item.id === assistente.id ? { ...item, here: true } : item,
      ),
    });
    return null;
  };
  const seguir = async () => {
    if (passo.tipo === "reposta" || passo.tipo === "assistentes") return props.onFechar();
    await comErro(() =>
      passo.tipo === "lugar"
        ? procurar()
        : passo.tipo === "copias"
          ? abrir(passo.copias)
          : repor(passo),
    );
  };

  return (
    <Sheet
      title={
        passo.tipo === "reposta"
          ? gt`Backup restored`
          : passo.tipo === "assistentes"
            ? gt`Bring one assistant`
            : gt`Restore a backup`
      }
      fullHeight
      onClose={props.onFechar}
      dismissDisabled={ocupado}
      confirm={{
        label:
          passo.tipo === "lugar"
            ? gt`Find backups`
            : passo.tipo === "copias"
              ? gt`Check the backup`
              : passo.tipo === "aberta"
                ? gt`Restore`
                : gt`Close`,
        loading: ocupado,
        disabled:
          (passo.tipo === "lugar" && lugar.folderRef?.trim() === "") ||
          (passo.tipo === "copias" && frase.trim() === ""),
        onPress: () => void seguir(),
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}
      >
        <Text textRole="body" className="text-foreground">
          {passo.tipo === "lugar"
            ? gt`Where is the backup?`
            : passo.tipo === "copias"
              ? gt`Pick the backup and type its recovery phrase.`
              : passo.tipo === "aberta"
                ? gt`The backup is complete and wasn’t changed. Nothing on this machine changed yet.`
                : passo.tipo === "assistentes"
                  ? gt`It comes with its instructions, memory, chat and routines. The routines stay stopped until you turn them on.`
                  : passo.reposta.restartNeeded
                    ? gt`Restart the app to finish. Routines, alarms and waiting messages arrive stopped: turn them on when the old computer is off.`
                    : gt`Everything is ready.`}
        </Text>
        {passo.tipo === "lugar" ? (
          <EscolhaDoLugar ambiente={ambiente} lugar={lugar} disabled={ocupado} onMudar={setLugar} />
        ) : null}
        {passo.tipo === "copias" ? (
          <>
            <ListSection separated>
              {passo.copias.map((copia) => (
                <ListChoiceRow
                  key={copia.ref.name}
                  label={formatarQuando(copia.createdAt)}
                  description={formatBytes(copia.sizeBytes)}
                  selected={copia.ref.name === escolhida}
                  disabled={ocupado}
                  onPress={() => setEscolhida(copia.ref.name)}
                />
              ))}
            </ListSection>
            <ListSection title={gt`Recovery phrase`}>
              <ListInputRow
                accessibilityLabel={gt`Recovery phrase`}
                placeholder={gt`The 12 words, with spaces between them`}
                value={frase}
                secret
                disabled={ocupado}
                onChangeText={(valor) => {
                  setFrase(valor);
                  setErro(null);
                }}
              />
            </ListSection>
          </>
        ) : null}
        {passo.tipo === "aberta" ? (
          <ListSection
            separated
            {...(passo.aberta.needsProof
              ? {
                  footer: gt`What is on this machine will be replaced. The current version stays saved in the app’s folder.`,
                }
              : {})}
          >
            <ListRowLayout label={gt`Machine`} detail={passo.aberta.machine} />
            <ListRowLayout label={gt`Date`} detail={formatarQuando(passo.aberta.createdAt)} />
            {passo.aberta.sections.map((seccao) => {
              const nome = nomeDaSeccao(seccao.id);
              return (
                <ListRowLayout
                  key={seccao.id}
                  label={nome === null ? seccao.id : messages(nome)}
                  detail={
                    seccao.known
                      ? seccao.items === 1
                        ? gt`1 item`
                        : gt`${{ count: seccao.items }} items`
                      : gt`Not known by this version, so it is skipped`
                  }
                />
              );
            })}
          </ListSection>
        ) : null}
        {passo.tipo === "aberta" ? (
          <>
            <View className="gap-1">
              <Text textRole="body" className="text-foreground">{gt`What doesn’t come back`}</Text>
              {JOCA_BACKUP_NEVER.map((fora) => (
                <Text key={fora} className="text-sm text-foreground-muted">
                  {jocaTexto_t(messages(JOCA_BACKUP_LEFT_OUT[fora]))}
                </Text>
              ))}
            </View>
            <Text textRole="body" className="text-foreground">
              {gt`Routines, alarms and waiting messages arrive stopped, so they never run on two computers at once.`}
            </Text>
            {passo.aberta.sections.some((seccao) => seccao.id === "assistentes") ? (
              <ListSection>
                <ListActionRow
                  label={gt`Bring just one assistant`}
                  disabled={ocupado}
                  onPress={() => void comErro(() => escolherAssistente(passo))}
                />
              </ListSection>
            ) : null}
          </>
        ) : null}
        {passo.tipo !== "assistentes" ? null : passo.assistentes.length === 0 ? (
          <Text textRole="body" className="text-foreground-muted">
            {gt`There are no assistants in this backup.`}
          </Text>
        ) : (
          <ListSection separated>
            {passo.assistentes.map((assistente) => (
              <ListActionRow
                key={assistente.id}
                label={assistente.name}
                description={assistente.here ? gt`Already here` : gt`Bring`}
                disabled={ocupado || assistente.here}
                onPress={() => void comErro(() => trazer(passo, assistente))}
              />
            ))}
          </ListSection>
        )}
        {erro === null ? null : (
          <Text textRole="body" className="text-danger-foreground" accessibilityRole="alert">
            {erro}
          </Text>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
