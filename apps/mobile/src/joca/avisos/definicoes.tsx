// «Não incomodar» e «Calados» no telemóvel: as mesmas escolhas do computador, que seguem a pessoa.
// «Em segundo plano» é só do computador.
import { useAtomValue } from "@effect/atom-react";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { mutedWithoutOwner } from "@t3tools/client-runtime/state/joca-calados";
import { scratchProjectDefaultLabel } from "@t3tools/client-runtime/state/scratch-project-title";
import type { AssistantId, JocaPersonSettings, JocaQuietException } from "@t3tools/contracts";
import { fusoDaPessoa } from "@t3tools/shared/jocaSilencio";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useProjects } from "../../state/entities";
import { useSemProjetosDosAssistentes } from "../inicio/foraDosChats";
import { personSync, usePersonSettings } from "../definicoes/pessoa";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { SearchTargetRow } from "../definicoes/alvo";
import { donosAtom } from "./donos";
import { useAmbienteDoJoca } from "./rpc";

const SILENCIO_POR_OMISSAO = { start: "23:00", end: "08:00" } as const;

function useMudarNaPessoa() {
  const gt = useGT();
  return (mudanca: Partial<JocaPersonSettings>) =>
    void personSync.change(mudanca).catch(() => Dialog.alert(gt`Couldn't save the change`));
}

function horaNoDia(hora: string): Date {
  const [h, m] = hora.split(":").map(Number);
  // Sem mudança de hora nesse dia, em nenhum fuso.
  const data = new Date(2000, 0, 1);
  data.setHours(h ?? 0, m ?? 0, 0, 0);
  return data;
}

function LinhaDaHora(props: {
  readonly label: string;
  readonly hora: string;
  readonly onMudar: (hora: string) => void;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${props.label}, ${props.hora}`}
        accessibilityState={{ expanded: aberto }}
        className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-70"
        onPress={() => setAberto(!aberto)}
      >
        <Text textRole="body" className="flex-1 text-foreground">
          {props.label}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {props.hora}
        </Text>
      </Pressable>
      {aberto ? (
        <DateTimePicker
          value={horaNoDia(props.hora)}
          mode="time"
          display={Platform.OS === "ios" ? "spinner" : "default"}
          onDismiss={() => setAberto(false)}
          onValueChange={(_, escolhida) => {
            if (Platform.OS === "android") setAberto(false);
            const dois = (n: number) => String(n).padStart(2, "0");
            props.onMudar(`${dois(escolhida.getHours())}:${dois(escolhida.getMinutes())}`);
          }}
        />
      ) : null}
    </View>
  );
}

function NaoIncomodar() {
  const gt = useGT();
  const { jocaQuietHours: silencio, jocaQuietExceptions: passam } = usePersonSettings();
  const mudar = useMudarNaPessoa();
  const mudarHora = (campo: "start" | "end", hora: string) => {
    if (silencio === null) return;
    mudar({
      jocaQuietHours: { ...silencio, [campo]: hora },
      jocaQuietTimeZone: fusoDaPessoa(),
    });
  };
  const excecoes: ReadonlyArray<readonly [JocaQuietException, string]> = [
    ["alarm", gt`Alarms`],
    ["payment", gt`Payments to confirm`],
    ["needsYou", gt`Other questions and approvals`],
  ];
  return (
    <View className="gap-4">
      <ListSection separated footer={gt`Notices wait in the bell until this time is over.`}>
        <SearchTargetRow
          key="silencio"
          // What gets through only shows with the hours on, so search lands on the switch.
          ids={["joca-quiet-hours", ...(silencio === null ? ["joca-quiet-exceptions"] : [])]}
        >
          <ListToggleRow
            label={gt`Quiet hours`}
            value={silencio !== null}
            onValueChange={(ligado) =>
              mudar({
                jocaQuietHours: ligado ? SILENCIO_POR_OMISSAO : null,
                jocaQuietTimeZone: ligado ? fusoDaPessoa() : null,
              })
            }
          />
        </SearchTargetRow>
        {silencio === null ? null : (
          <LinhaDaHora
            label={gt`Start of quiet hours`}
            hora={silencio.start}
            onMudar={(hora) => mudarHora("start", hora)}
          />
        )}
        {silencio === null ? null : (
          <LinhaDaHora
            label={gt`End of quiet hours`}
            hora={silencio.end}
            onMudar={(hora) => mudarHora("end", hora)}
          />
        )}
      </ListSection>
      {silencio === null ? null : (
        <SearchTargetRow ids={["joca-quiet-exceptions"]}>
          <ListSection separated title={gt`What still gets through`}>
            {excecoes.map(([chave, nome]) => (
              <ListToggleRow
                key={chave}
                label={nome}
                value={passam.includes(chave)}
                onValueChange={(ligado) =>
                  mudar({
                    jocaQuietExceptions: ligado
                      ? [...passam.filter((item) => item !== chave), chave]
                      : passam.filter((item) => item !== chave),
                  })
                }
              />
            ))}
          </ListSection>
        </SearchTargetRow>
      )}
    </View>
  );
}

function Calados() {
  const gt = useGT();
  const m = useMessages();
  const pessoa = usePersonSettings();
  const calados = pessoa.jocaMutedProjects;
  const mudar = useMudarNaPessoa();
  const todos = useProjects();
  const daPessoa = useSemProjetosDosAssistentes(todos);
  // An assistant has its own mute; its folder shows here only if it is already muted.
  const projetos = [
    ...new Map(
      todos
        .filter((projeto) => calados.includes(projeto.id) || daPessoa.includes(projeto))
        .map((projeto) => [projeto.id, projeto]),
    ).values(),
  ];
  const semDono = mutedWithoutOwner(pessoa, useAtomValue(donosAtom));
  if (projetos.length === 0 && semDono.length === 0) {
    return <Text className="px-4 text-sm text-foreground-muted">{gt`No projects yet.`}</Text>;
  }
  return (
    <SearchTargetRow ids={["joca-muted-projects"]}>
      <ListSection
        separated
        title={gt`Muted projects`}
        footer={gt`Finished work from muted projects only shows in the bell. Alarms and what waits on you still ring.`}
      >
        {projetos.map((projeto) => (
          <ListToggleRow
            key={projeto.id}
            label={scratchProjectDefaultLabel(projeto, m) ?? projeto.title}
            value={calados.includes(projeto.id)}
            onValueChange={(ligado) =>
              mudar({
                jocaMutedProjects: ligado
                  ? [...calados, projeto.id]
                  : calados.filter((id) => id !== projeto.id),
              })
            }
          />
        ))}
        {semDono.map(({ id, kind, gone, remove }) => (
          <ListActionRow
            key={id}
            label={
              kind === "project"
                ? gone
                  ? gt`Muted project: not on any machine connected to this device. Remove`
                  : gt`Muted project: not on any machine connected now. Remove`
                : gone
                  ? gt`Muted assistant: not on any machine connected to this device. Remove`
                  : gt`Muted assistant: not on any machine connected now. Remove`
            }
            onPress={() =>
              void Dialog.confirm({
                title: gt`Remove it from the muted list?`,
                message: gt`If it still exists on a machine this device does not know, its notices ring again on all your machines.`,
                confirmText: gt`Remove`,
                destructive: true,
                onConfirm: () => mudar(remove),
              })
            }
          />
        ))}
      </ListSection>
    </SearchTargetRow>
  );
}

/** A row for each assistant's page, which belongs to the assistants. */
export function CalarAssistenteRow(props: { readonly assistantId: AssistantId }) {
  const gt = useGT();
  const { jocaMutedAssistants: calados } = usePersonSettings();
  const mudar = useMudarNaPessoa();
  return (
    <ListToggleRow
      label={gt`Mute this assistant`}
      description={gt`Its finished work only shows in the bell. Alarms and what waits on you still ring.`}
      value={calados.includes(props.assistantId)}
      onValueChange={(ligado) =>
        mudar({
          jocaMutedAssistants: ligado
            ? [...calados, props.assistantId]
            : calados.filter((id) => id !== props.assistantId),
        })
      }
    />
  );
}

function ComMaquina(props: { readonly parte: "silencio" | "calados" }) {
  const environmentId = useAmbienteDoJoca();
  if (environmentId === null) return null;
  return props.parte === "silencio" ? <NaoIncomodar /> : <Calados />;
}

export const renderSection: JocaSettingsRenderer = (section) =>
  section.id === "background" ? null : (
    <ComMaquina parte={section.id === "notices-quiet" ? "silencio" : "calados"} />
  );
