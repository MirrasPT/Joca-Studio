// As teclas que param o controlo do computador, em qualquer programa. Só na app de computador.
import { JOCA_CONTROL_DEFAULT_STOP_SHORTCUT, type KeybindingShortcut } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { EscolherAtalho } from "../atalhos/EscolherAtalho";
import { ponteDoControlo } from "./ponte";

export function JocaAtalhoDePararRow() {
  const gt = useGT();
  const chosen = useClientSettings((s) => s.jocaControlStopShortcut);
  const ponte = ponteDoControlo();
  if (ponte === undefined) return null;
  const save = (jocaControlStopShortcut: KeybindingShortcut | null) =>
    void updateClientSettings({ jocaControlStopShortcut })
      .then(() => ponte.shortcutChanged())
      .catch(() => {
        toastManager.add({ type: "error", title: gt`Couldn't save the change` });
      });
  const title = gt`Shortcut to stop computer use`;
  return (
    <SettingsRow
      id="controlo-atalho-parar"
      devicePreference
      title={title}
      description={gt`Stops any agent using this computer, in any program. Only on this computer.`}
      control={
        <div className="flex items-center gap-2">
          {chosen === null ? null : (
            <Button size="sm" variant="ghost" onClick={() => save(null)}>
              {gt`Reset`}
            </Button>
          )}
          <EscolherAtalho
            command="joca.control.stop"
            label={title}
            value={chosen ?? JOCA_CONTROL_DEFAULT_STOP_SHORTCUT}
            required
            onChange={save}
          />
        </div>
      }
    />
  );
}
