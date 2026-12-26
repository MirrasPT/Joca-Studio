import { aDesarquivar, paiDoBot } from "@t3tools/client-runtime/state/joca-bots";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { podePromoverEm, usePromoverBot } from "./estado";

/**
 * A bot comes out of the archive with its chat, or as a chat of its own: alone it would be a bot of
 * a chat nobody can open.
 */
export function useDesarquivarBot() {
  const gt = useGT();
  const { promover } = usePromoverBot();
  return (
    bot: EnvironmentThreadShell,
    arquivados: ReadonlyArray<EnvironmentThreadShell>,
    desarquivar: (chats: ReadonlyArray<EnvironmentThreadShell>) => void,
    promovido: () => void,
  ) => {
    const ref = paiDoBot(bot);
    const pai = arquivados.find(
      (chat) => chat.id === ref?.threadId && chat.environmentId === ref.environmentId,
    );
    if (pai === undefined) return desarquivar([bot]);
    void Dialog.choose(
      gt`This is a bot of “${{ title: pai.title }}”, which is in the archive too`,
      [
        { text: gt`Unarchive its chat`, onPress: () => desarquivar(aDesarquivar(bot, arquivados)) },
        ...(podePromoverEm(bot.environmentId)
          ? [
              {
                text: gt`Make it a chat`,
                onPress: () =>
                  void promover({ environmentId: bot.environmentId, threadId: bot.id }).then(
                    promovido,
                  ),
              },
            ]
          : []),
      ],
    );
  };
}
