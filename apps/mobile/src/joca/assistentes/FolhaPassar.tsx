// Joca Studio — passar um assistente para outro computador, no telemóvel: qual, para onde e um botão. As
// rotinas param no de origem antes de sair e só começam no outro depois de chegar.
import { useAtomValue } from "@effect/atom-react";
import { moveAssistant } from "@t3tools/client-runtime/state/joca-passar";
import type { AssistantId, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { environmentServerConfigsAtom } from "../../state/server";
import { useRemoteConnectionStatus } from "../../state/use-remote-environment-registry";
import { useAssistants } from "../permissoes/rpc";
import { useListaDosAssistentes } from "./dados";
import { lerPassagem, ligarAsRotinas, pararAsRotinas, receber, sair, useOQueFicou } from "./passar";

interface Escolhido {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
}

export function FolhaPassar(props: { readonly onFechar: () => void }) {
  const gt = useGT();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const maquinas = useRemoteConnectionStatus().connectedEnvironments.filter(
    (maquina) =>
      maquina.connectionState === "connected" &&
      Boolean(configs.get(maquina.environmentId)?.jocaWorkspaceRoot),
  );
  const [escolhido, setEscolhido] = useState<Escolhido | null>(null);
  const [para, setPara] = useState<EnvironmentId | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  /** Trying again can't work, and its answer would take the warning's place. */
  const [podeTerChegado, setPodeTerChegado] = useState(false);
  const oQueFicou = useOQueFicou();
  const lista = useListaDosAssistentes();
  const nadaParaPassar =
    !lista.loading &&
    !lista.assistants.some(
      ({ environmentId, assistant }) =>
        assistant.state === "ready" &&
        assistant.moved === undefined &&
        maquinas.some((maquina) => maquina.environmentId === environmentId),
    );
  const destinos = maquinas.filter((maquina) => maquina.environmentId !== escolhido?.environmentId);
  const destino = destinos.find((maquina) => maquina.environmentId === para) ?? destinos[0] ?? null;

  const passar = async () => {
    if (escolhido === null || destino === null) return;
    const { environmentId, assistantId } = escolhido;
    setOcupado(true);
    setErro(null);
    const resultado = await moveAssistant({
      there: () => lerPassagem(destino.environmentId, assistantId),
      here: () => lerPassagem(environmentId, assistantId),
      leave: () =>
        sair(environmentId, {
          assistantId,
          toMachine: destino.environmentLabel,
          toEnvironmentId: destino.environmentId,
        }),
      receive: (pacote) => receber(destino.environmentId, pacote),
      closeHere: () =>
        pararAsRotinas(environmentId, {
          assistantId,
          toMachine: destino.environmentLabel,
          toEnvironmentId: destino.environmentId,
        }),
      startThere: () => ligarAsRotinas(destino.environmentId, assistantId),
      startHere: () => ligarAsRotinas(environmentId, assistantId),
    });
    setOcupado(false);
    if (resultado._tag === "Failed") {
      const ficou = oQueFicou(resultado.leftOut, resultado.chatUnconfirmed);
      setPodeTerChegado(resultado.mayBeThere);
      const erro = resultado.mayBeThere
        ? gt`${{ reason: resultado.error }} It may have arrived on ${{ machine: destino.environmentLabel }}, so it stays stopped here: it takes no messages and runs no routines. Check there before turning it on.`
        : resultado.stillStopped
          ? gt`${{ reason: resultado.error }} It stays stopped, with no messages and no routines: turn it on from its page.`
          : resultado.error;
      return setErro(ficou === null ? erro : `${erro}\n\n${ficou}`);
    }
    // One dialog for everything: on Android a second one takes the place of the first.
    const ficou = oQueFicou(resultado.leftOut, resultado.chatUnconfirmed);
    const juntar = (texto: string) => (ficou === null ? texto : `${texto}\n\n${ficou}`);
    if (resultado.stoppedThere) {
      Dialog.alert(
        gt`It arrived, but it is stopped`,
        juntar(
          gt`It takes no messages and runs no routines yet, there or here. Turn it on from its page on ${{ machine: destino.environmentLabel }}.`,
        ),
      );
    } else if (resultado.routinesOff) {
      Dialog.alert(
        gt`Moved, with routines still stopped`,
        juntar(gt`Turn them on in Scheduled tasks, on ${{ machine: destino.environmentLabel }}.`),
      );
    } else if (ficou !== null) {
      // A doubt alone is its own title: nothing is known to have stayed behind.
      if (resultado.leftOut === undefined) Dialog.alert(ficou);
      else Dialog.alert(gt`Part of the chat stayed behind`, ficou);
    }
    props.onFechar();
  };

  return (
    <Sheet
      title={gt`Move an assistant`}
      fullHeight
      onClose={props.onFechar}
      dismissDisabled={ocupado}
      confirm={{
        label: gt`Move`,
        loading: ocupado,
        disabled: escolhido === null || destino === null || podeTerChegado,
        onPress: () => void passar(),
      }}
    >
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}>
        <Text textRole="body" className="text-foreground">
          {gt`It takes its instructions, memory, routines and chat. What you allowed it to do does not go with it.`}
        </Text>
        {maquinas.map((maquina) => (
          <AssistentesDaMaquina
            key={maquina.environmentId}
            environmentId={maquina.environmentId}
            nome={maquina.environmentLabel}
            escolhido={escolhido}
            disabled={ocupado}
            onEscolher={(assistantId) => {
              // Tapping the same one again must not take the warning away.
              if (
                escolhido?.environmentId === maquina.environmentId &&
                escolhido.assistantId === assistantId
              ) {
                return;
              }
              setEscolhido({ environmentId: maquina.environmentId, assistantId });
              setErro(null);
              setPodeTerChegado(false);
            }}
          />
        ))}
        {escolhido === null && nadaParaPassar ? (
          <Text textRole="body" className="text-foreground-muted">
            {gt`There is no assistant to move. One that already moved is turned on again from its page.`}
          </Text>
        ) : null}
        {escolhido === null ? null : destinos.length === 0 ? (
          <Text textRole="body" className="text-foreground-muted">
            {gt`No other computer is connected. Connect it first, or bring the assistant out of a backup there.`}
          </Text>
        ) : (
          <ListSection
            title={gt`To`}
            footer={gt`It stops on the computer it leaves before anything is sent. Once it arrives and starts on the other, the first stays stopped, marked as moved. Nothing is deleted, and you can turn it on again.`}
            separated
          >
            {destinos.map((maquina) => (
              <ListChoiceRow
                key={maquina.environmentId}
                label={maquina.environmentLabel}
                selected={destino?.environmentId === maquina.environmentId}
                disabled={ocupado}
                onPress={() => setPara(maquina.environmentId)}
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

function AssistentesDaMaquina(props: {
  readonly environmentId: EnvironmentId;
  readonly nome: string;
  readonly escolhido: Escolhido | null;
  readonly disabled: boolean;
  readonly onEscolher: (assistantId: AssistantId) => void;
}) {
  const assistentes = (useAssistants(props.environmentId).data?.assistants ?? []).filter(
    (assistente) => assistente.state === "ready" && assistente.moved === undefined,
  );
  if (assistentes.length === 0) return null;
  return (
    <ListSection title={props.nome} separated>
      {assistentes.map((assistente) => (
        <ListChoiceRow
          key={assistente.id}
          label={assistente.name}
          selected={
            props.escolhido?.environmentId === props.environmentId &&
            props.escolhido.assistantId === assistente.id
          }
          disabled={props.disabled}
          onPress={() => props.onEscolher(assistente.id)}
        />
      ))}
    </ListSection>
  );
}
