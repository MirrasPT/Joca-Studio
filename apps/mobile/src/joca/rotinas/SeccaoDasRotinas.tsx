import type { AssistantId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { nextLocalHour } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import {
  EnvironmentTasks,
  type ScheduledTaskRoutes,
  type TasksEnvironment,
} from "../../features/settings/SettingsScheduledTasksRouteScreen";
import { useScheduledTaskEditor } from "../../features/settings/scheduled-task-editor";
import { editDraft } from "../../features/settings/scheduledTaskDraft";

/** One assistant's routines and alarms, for its page. */
export function SeccaoDasRotinas(props: {
  readonly environment: TasksEnvironment;
  readonly assistantId: AssistantId;
  /** Its machine is off: what is known stays on screen, and nothing can be changed. */
  readonly desligada: boolean;
}) {
  const gt = useGT();
  const { assistantId, desligada, environment } = props;
  const { startEditor, draftForEnvironment } = useScheduledTaskEditor();
  const navigation = useNavigation<NativeStackNavigationProp<ScheduledTaskRoutes>>();
  const [now] = useState(Date.now);
  const abrir = (alarme: boolean) => {
    const draft = draftForEnvironment(environment.environmentId);
    startEditor({
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
      draft: {
        ...draft,
        assistantId,
        schedule: alarme
          ? {
              ...draft.schedule,
              mode: "once",
              runAt: nextLocalHour(Date.now()).toISOString(),
            }
          : draft.schedule,
      },
    });
    navigation.navigate("SettingsScheduledTaskNew");
  };
  return (
    <View className="gap-3">
      <EnvironmentTasks
        environment={environment}
        assistantId={assistantId}
        now={now}
        projectIds={null}
        disabled={desligada}
        onEdit={(task) => {
          startEditor({
            environmentId: environment.environmentId,
            environmentLabel: environment.label,
            draft: editDraft(task),
          });
          navigation.navigate("SettingsScheduledTaskEdit");
        }}
      />
      <View className="flex-row flex-wrap gap-2">
        <Button label={gt`New alarm`} disabled={desligada} onPress={() => abrir(true)} />
        <Button label={gt`New routine`} disabled={desligada} onPress={() => abrir(false)} />
      </View>
    </View>
  );
}
