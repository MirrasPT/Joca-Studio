// Joca Studio — VOZ-PAUSA: interruptor «Pausar o som enquanto ditas» nas Definições → Voz, só na app
// de computador. Mostra porquê quando a última pausa falhou (Automação do macOS, JavaScript do browser).
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Switch } from "../../components/ui/switch";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  hasVoicePauseBridge,
  problemasDaPausa,
  readVoicePauseStatus,
  type VoicePauseApp,
  type VoicePauseAppState,
  type VoicePauseStatus,
} from "./pausarSom";

export function JocaPausarSomRow() {
  const gt = useGT();
  const settings = useClientSettings();
  const [status, setStatus] = useState<VoicePauseStatus | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lê o estado da pausa do processo do Electron ao abrir as Definições
  useEffect(() => {
    let cancelled = false;
    void readVoicePauseStatus().then((value) => {
      if (!cancelled) setStatus(value);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!hasVoicePauseBridge()) return null;

  const appName = (app: VoicePauseApp): string => {
    switch (app) {
      case "spotify":
        // oxlint-disable-next-line t3code/no-untranslated-copy -- nome de produto
        return "Spotify";
      case "music":
        return gt({ context: "Apple Music app" })`Music`;
      case "chrome":
        return "Chrome";
      case "safari":
        return "Safari";
      case "windows":
        return "Windows";
    }
  };
  const problemText = (app: VoicePauseApp, state: VoicePauseAppState): string => {
    const name = appName(app);
    switch (state) {
      case "no-automation":
        return gt`${{ app: name }}: macOS did not allow Joca Studio to control it. Allow it in System Settings → Privacy & Security → Automation.`;
      case "no-javascript":
        return gt`${{ app: name }}: turn on “Allow JavaScript from Apple Events” (Chrome: View → Developer; Safari: Develop menu).`;
      case "timeout":
        return gt`${{ app: name }}: did not answer in time.`;
      default:
        return gt`${{ app: name }}: could not be paused.`;
    }
  };

  const description =
    status === null
      ? undefined
      : !status.supported
        ? gt`Not available on this system.`
        : status.platform === "darwin"
          ? gt`Pauses Spotify, Music, Chrome and Safari while you record and resumes only what was paused here.`
          : gt`Pauses what is playing in the Windows media controls while you record and resumes only what was paused here.`;
  const problems = status === null ? [] : problemasDaPausa(status);

  return (
    <SettingsRow
      title={gt`Pause audio while dictating`}
      description={description}
      control={
        <Switch
          aria-label={gt`Pause audio while dictating`}
          checked={settings.jocaVoicePauseMedia}
          disabled={status?.supported === false}
          onCheckedChange={(checked) =>
            void updateClientSettings({ jocaVoicePauseMedia: Boolean(checked) })
          }
        />
      }
    >
      {problems.length === 0 ? null : (
        <ul className="flex flex-col gap-1 pt-2 text-muted-foreground text-xs">
          {problems.map((problem) => (
            <li key={`${problem.app}-${problem.state}`}>
              {problemText(problem.app, problem.state)}
            </li>
          ))}
        </ul>
      )}
    </SettingsRow>
  );
}
