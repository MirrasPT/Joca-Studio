import type {
  EnvironmentId,
  JocaRoutineMissed,
  JocaRoutinesSnapshot,
  ScheduledTask,
} from "@t3tools/contracts";
import { dateLocale } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { jocaTexto_t } from "../i18n/texto";
import { decidirFalhada, retomarTudo } from "./assistentes";

const dataEHora = (instant: string, locale: string) =>
  new Intl.DateTimeFormat(dateLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(instant),
  );

export function TudoParado(props: {
  readonly environmentId: EnvironmentId;
  /** Stopped because this came from a backup: the old computer may still be running the same. */
  readonly reposto?: boolean;
}) {
  const gt = useGT();
  const [ocupado, setOcupado] = useState(false);
  return (
    <View className="gap-2 bg-warning px-4 py-3">
      <Text className="text-sm text-warning-foreground">
        {props.reposto === true
          ? gt`This came from a backup. Routines, alarms and waiting messages are stopped, because the old computer may be doing the same work. Resume once it is off.`
          : gt`Everything is stopped. Routines don't run until you resume.`}
      </Text>
      <Button
        label={gt`Resume`}
        loading={ocupado}
        onPress={async () => {
          setOcupado(true);
          const resultado = await retomarTudo(props.environmentId);
          setOcupado(false);
          if (resultado._tag === "Failure") Dialog.alert(gt`Couldn't resume`, resultado.error);
        }}
      />
    </View>
  );
}

/** What the last run found, for a routine of an assistant. */
export function ResultadoDaRotina(props: {
  readonly snapshot: JocaRoutinesSnapshot | null;
  readonly task: ScheduledTask;
}) {
  const gt = useGT();
  const locale = useLocale();
  if (props.task.assistantId === undefined) return null;
  const ultimo = props.snapshot?.routines.find(
    (routine) => routine.id === props.task.id,
  )?.lastOutcome;
  const quando = ultimo?.at ?? props.task.lastRunAt;
  const time = quando === null ? "" : dataEHora(quando, locale);
  const waiting = props.task.waitingForAssistant === true;
  return (
    <>
      {waiting ? (
        <Text className="text-sm text-foreground-muted">{gt`Waiting for the assistant`}</Text>
      ) : null}
      {waiting && quando === null ? null : (
        <Text className="text-sm text-foreground-muted" numberOfLines={3}>
          {quando === null
            ? gt`Hasn't run yet`
            : ultimo == null
              ? gt`Last run on ${{ time }}`
              : gt`Last run on ${{ time }}: ${{ result: ultimo.summary }}`}
        </Text>
      )}
    </>
  );
}

/** The same question the notice asks: whichever is answered first counts. */
export function PerguntaDaFalhada(props: {
  readonly environmentId: EnvironmentId;
  readonly falhada: JocaRoutineMissed;
  readonly alarme: boolean;
  readonly onRespondida: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { environmentId, falhada, alarme } = props;
  const [ocupado, setOcupado] = useState(false);
  const responder = async (decision: "run" | "dismiss") => {
    setOcupado(true);
    const resultado = await decidirFalhada(environmentId, falhada, decision);
    setOcupado(false);
    if (resultado._tag === "Failure") Dialog.alert(gt`Couldn't save the answer`, resultado.error);
    else if (resultado.value.status === "waiting") {
      Dialog.alert(gt`It runs next`, jocaTexto_t(resultado.value.notRun ?? ""));
    }
    props.onRespondida();
  };
  const time = dataEHora(falhada.lastDueAt, locale);
  return (
    <View className="gap-2 bg-warning px-4 py-3">
      <Text className="text-sm text-warning-foreground">
        {falhada.stillOpen === "hourly-limit"
          ? gt`You said yes, but it reached its limit of runs per hour. Answer again later, or raise the limit.`
          : falhada.stillOpen === "failed"
            ? gt`You said yes, but it couldn't start. You can try again.`
            : alarme
              ? gt`It didn't ring on ${{ time }}. Run it now?`
              : falhada.missedCount === 1
                ? gt`It didn't run on ${{ time }}. Run it now?`
                : gt`It didn't run ${{ count: falhada.missedCount }} times, the last on ${{ time }}. Run it once now?`}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        <Button
          tone="primary"
          label={gt`Run it now`}
          disabled={ocupado}
          onPress={() => void responder("run")}
        />
        <Button
          label={gt`Don't run it`}
          disabled={ocupado}
          onPress={() => void responder("dismiss")}
        />
      </View>
    </View>
  );
}
