// Joca Studio — ASSIST: interruptor «Janela flutuante do JOCA» nas Definições → Acerca de → App.
// Só no computador (ponte `jocaDesktop`). Desligada por omissão (JOCA-V2); quem a abre e fecha é o
// `JocaAssistantMainHost`, ao ver a definição mudar.
// JOCA-OLHO: diz a tecla global para falar com o JOCA, e se outra app a tem.
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Switch } from "../../components/ui/switch";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { rotuloDaTecla } from "./flutuante/logica";
import {
  type AtalhoDoJoca,
  estadoDaTecla,
  falhaDaPonte,
  lerAtalho,
  ouvirSincronizacao,
  ponteDoAssistente,
} from "./ponte";

export function JocaAssistantWindowRow() {
  const gt = useGT();
  const messages = useMessages();
  const enabled = useClientSettings((settings) => settings.jocaAssistantWindowEnabled);
  const ponte = ponteDoAssistente();
  const [atalho, setAtalho] = useState<AtalhoDoJoca | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the global shortcut the desktop main process registered, again after each sync opens or closes the JOCA window
  useEffect(() => {
    if (!ponte) return;
    const ler = () =>
      void ponte
        .readAssistantHotkey()
        .then((valor) => setAtalho(lerAtalho(valor)))
        .catch(falhaDaPonte("readAssistantHotkey"));
    ler();
    return ouvirSincronizacao(ler);
  }, [ponte]);

  if (!ponte) {
    return (
      <SettingsRow
        title={gt`Floating assistant window`}
        description={gt`Only in the computer app: a browser can’t keep a window on top of the others.`}
      />
    );
  }
  const estado = enabled ? estadoDaTecla(atalho) : null;
  const tecla = atalho === null ? null : rotuloDaTecla(atalho, messages);
  return (
    <SettingsRow
      title={gt`Floating assistant window`}
      description={
        <>
          {gt`Keep the assistant in a small window on top of the others.`}
          {estado !== null && tecla !== null ? (
            <>
              {" "}
              {estado === "livre"
                ? gt`Press ${{ key: tecla }} anywhere to talk to the assistant.`
                : gt`${{ key: tecla }} is taken by another app. Click the eye to talk to the assistant.`}
            </>
          ) : null}
        </>
      }
      control={
        <Switch
          aria-label={gt`Floating assistant window`}
          checked={enabled}
          onCheckedChange={(checked) =>
            void updateClientSettings({ jocaAssistantWindowEnabled: checked })
          }
        />
      }
    />
  );
}
