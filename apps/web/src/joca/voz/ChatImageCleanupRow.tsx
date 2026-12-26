// Joca Studio — V1.3: interruptor «Enviar imagem do chat para a limpeza» nas Definições → Voz → Cleanup.
// Ligado por omissão (`applyJocaDefaultsOnce("voz-v1")` em `joca/voz.ts`).
import { useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Switch } from "../../components/ui/switch";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";

export function JocaChatImageCleanupRow() {
  const gt = useGT();
  const settings = useClientSettings();
  return (
    <SettingsRow
      title={gt`Send a picture of the chat to the cleanup`}
      description={gt`Adds the current chat to the request, only as context, and never saves it. It goes as a picture in the desktop app when the cleanup model is Claude; otherwise the visible text of the chat is sent.`}
      control={
        <Switch
          aria-label={gt`Send a picture of the chat to the cleanup`}
          checked={settings.jocaSpeechCleanupChatImage}
          onCheckedChange={(checked) =>
            void updateClientSettings({ jocaSpeechCleanupChatImage: checked })
          }
        />
      }
    />
  );
}
