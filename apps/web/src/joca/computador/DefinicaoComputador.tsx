// JOCA: COMPUTADOR — «Controlo do computador» nas Definições do JOCA: ligar/desligar e as apps
// que o dono já deixou usar, cada uma com «Retirar» (volta a perguntar na próxima vez).
import { T, useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../../components/settings/useScopedSettings";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { JocaAtalhoDePararRow } from "../controlo/AtalhoDeParar";

export function JocaComputadorRows() {
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const apps = settings.jocaComputerUseApps;
  return (
    <>
      <SettingsRow
        serverScoped
        settingKeys={["jocaComputerUseEnabled"]}
        title={gt`Computer use`}
        description={
          <T>
            Agents can see and use your apps. On their own they work behind your windows, in
            programs that allow it, or with you on your screen. Below Full access, each app asks for
            your permission first.
          </T>
        }
        control={
          <Switch
            checked={settings.jocaComputerUseEnabled}
            onCheckedChange={(checked) =>
              updateSettings({ jocaComputerUseEnabled: Boolean(checked) })
            }
            aria-label={gt`Computer use`}
          />
        }
      />
      <JocaAtalhoDePararRow />
      <SettingsRow
        serverScoped
        settingKeys={["jocaComputerUseApps"]}
        title={gt`Allowed apps`}
        description={
          apps.length === 0 ? (
            <T>No app allowed yet. Below Full access, agents ask the first time they need one.</T>
          ) : (
            <T>Remove an app and agents ask again before using it.</T>
          )
        }
      >
        {apps.length === 0 ? null : (
          <ul className="mt-2 space-y-1.5">
            {apps.map((app) => (
              <li key={app} className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0 truncate">{app}</span>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    updateSettings({
                      jocaComputerUseApps: apps.filter((entry) => entry !== app),
                    })
                  }
                >
                  {gt`Remove`}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingsRow>
    </>
  );
}
