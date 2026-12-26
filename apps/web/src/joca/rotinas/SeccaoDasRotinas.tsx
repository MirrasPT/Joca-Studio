import type { AssistantId, EnvironmentId, ScheduledTask } from "@t3tools/contracts";
import { groupRoutines, turnedOffWithItsProject } from "@t3tools/client-runtime/state/joca-rotinas";
import { useAtomValue } from "@effect/atom-react";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import {
  ScheduledTaskEditorDialog,
  ScheduledTaskRow,
  ScheduledTaskRowsSkeleton,
} from "../../components/settings/ScheduledTasksSettings";
import type { DraftState } from "../../components/settings/scheduledTasksSettings.logic";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { avisarSeFalhou, correrEm } from "../assistente/avisos/rpc";
import { useAssistentes } from "./assistentes";
import { TudoParado, useRecarregarRotinas } from "./LinhaDaRotina";

/** One assistant's routines and alarms, for its page. */
export function SeccaoDasRotinas(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
  /** Its machine is off: what is known stays on screen, and nothing can be changed. */
  readonly desligada: boolean;
}) {
  const gt = useGT();
  const { assistantId, desligada, environmentId } = props;
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  const { assistentes, parado, reposto } = useAssistentes(environmentId);
  const podeMudar = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const [aberto, setAberto] = useState<{
    readonly task: ScheduledTask | null;
    readonly template?: Partial<DraftState>;
  } | null>(null);
  useRecarregarRotinas(environmentId, data?.tasks);
  const rotinas =
    data === null
      ? null
      : (groupRoutines(data.tasks, assistentes).find((group) => group.assistant?.id === assistantId)
          ?.tasks ?? []);

  return (
    <SettingsSection
      id="rotinas"
      title={<T>Routines and alarms</T>}
      headerAction={
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={desligada || !podeMudar}
            onClick={() =>
              setAberto({ task: null, template: { assistantId, scheduleMode: "once" } })
            }
          >
            <T>New alarm</T>
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={desligada || !podeMudar}
            onClick={() => setAberto({ task: null, template: { assistantId } })}
          >
            <T>New routine</T>
          </Button>
        </div>
      }
    >
      {parado && !desligada ? <TudoParado environmentId={environmentId} reposto={reposto} /> : null}
      <DeUmProjetoRetirado
        environmentId={environmentId}
        rotinas={rotinas ?? []}
        bloqueado={desligada || !podeMudar}
      />
      {rotinas === null ? (
        error === null && !desligada ? (
          <ScheduledTaskRowsSkeleton />
        ) : (
          <SettingsRow
            title={gt`Couldn't read the routines`}
            description={error ?? gt`They show up when the machine is back.`}
          />
        )
      ) : rotinas.length === 0 ? (
        <SettingsRow
          title={gt`No routines`}
          description={gt`A routine repeats at the hours you choose. An alarm rings once and is done. You can also ask for them in the chat.`}
        />
      ) : (
        rotinas.map((task) => (
          <ScheduledTaskRow
            key={task.id}
            environmentId={environmentId}
            task={task}
            timeZone={data?.timeZone}
            onEdit={() => setAberto({ task })}
          />
        ))
      )}
      {aberto === null ? null : (
        <ScheduledTaskEditorDialog
          initialEnvironmentId={environmentId}
          task={aberto.task}
          template={aberto.template}
          onClose={() => setAberto(null)}
        />
      )}
    </SettingsSection>
  );
}

/** They came from a project that was removed, and start again only when the person says so. */
function DeUmProjetoRetirado(props: {
  readonly environmentId: EnvironmentId;
  readonly rotinas: ReadonlyArray<ScheduledTask>;
  readonly bloqueado: boolean;
}) {
  const gt = useGT();
  const [aLigar, setALigar] = useState(false);
  const paradas = props.rotinas.filter(turnedOffWithItsProject);
  if (paradas.length === 0) return null;
  const ligar = async () => {
    setALigar(true);
    for (const { id } of paradas) {
      const resultado = await correrEm(
        props.environmentId,
        serverEnvironment.setScheduledTaskEnabled,
        { id, enabled: true },
      );
      avisarSeFalhou(gt`Couldn't turn on a routine`, resultado);
    }
    setALigar(false);
  };
  return (
    <SettingsRow
      role="status"
      title={gt`${plural(
        { count: paradas.length },
        {
          one: part`${{ count: paradas.length }} routine is off`,
          other: part`${{ count: paradas.length }} routines are off`,
        },
      )}`}
      description={gt`The project they worked in was removed. They now work in this assistant's folder.`}
      control={
        <Button size="sm" disabled={props.bloqueado || aLigar} onClick={() => void ligar()}>
          {aLigar ? <Spinner /> : null}
          <T>Turn on</T>
        </Button>
      }
    />
  );
}
