import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { memoryScopeKey } from "@t3tools/client-runtime/state/joca-memoria";
import type { EnvironmentId, OrchestrationV2TurnItem } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { memoryCommands } from "./comandos";
import { desfazerNoChat } from "./rpc";

/**
 * What the chat's line about the memory offers: taking back what was saved, and going to the
 * changes that wait for a yes. The whole line is one touch, so with both it asks which.
 */
export function useMemoryNotice(
  environmentId: EnvironmentId,
  item: OrchestrationV2TurnItem,
): { readonly label: string; readonly hint: string; readonly onPress?: () => void } | null {
  const gt = useGT();
  const navigation = useNavigation();
  const podeMudar = useAtomValue(memoryCommands.undo.permissionAtom(environmentId));
  if (item.type !== "system_notice" || item.jocaMemory === undefined) return null;
  const { changes, undone, waiting = [], notRestored = [] } = item.jocaMemory;

  const desfazer = () =>
    void desfazerNoChat(environmentId, { threadId: item.threadId, itemId: item.id }).then(
      (resultado) => {
        if (resultado._tag === "Failure") {
          Dialog.alert(gt`It is still in the memory`, resultado.error);
        }
      },
    );
  const [primeira] = waiting;
  const ver =
    primeira === undefined
      ? null
      : () =>
          navigation.navigate("JocaMemoria", {
            machine: environmentId,
            memory: memoryScopeKey(primeira),
          });
  const undo = gt({ context: "takes back what was saved in the memory" })`Take back`;
  const see = gt({ context: "opens the memory changes that wait for a yes" })`See`;
  const daParaDesfazer = changes.length > 0 && !undone && podeMudar;

  if (ver !== null) {
    return {
      label: see,
      hint: gt`Opens the memory. Long press to copy.`,
      onPress: daParaDesfazer
        ? () =>
            void Dialog.choose(item.message, [
              { text: see, onPress: ver },
              { text: undo, onPress: desfazer },
            ])
        : ver,
    };
  }
  if (undone && notRestored.length > 0) {
    return {
      label: gt`Undone in part`,
      hint: gt`Shows what could not be put back. Long press to copy.`,
      onPress: () => void Dialog.alert(gt`Not put back`, notRestored.join("\n")),
    };
  }
  if (undone) {
    return {
      label: gt({ context: "what was saved in the memory was taken back" })`Undone`,
      hint: gt`Long press to copy.`,
    };
  }
  if (!daParaDesfazer) return null;
  return {
    label: undo,
    hint: gt`Takes it out of the memory. Long press to copy.`,
    onPress: () =>
      void Dialog.confirm({
        title: gt`Take this out of the memory?`,
        message: item.message,
        confirmText: undo,
        onConfirm: desfazer,
      }),
  };
}
