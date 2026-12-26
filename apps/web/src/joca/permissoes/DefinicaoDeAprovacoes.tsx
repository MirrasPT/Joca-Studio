import { T, useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../../components/settings/useScopedSettings";
import { Switch } from "../../components/ui/switch";

/** It counts for the assistants that live on this machine, wherever their bots run. */
export function JocaPoucasAprovacoesRow() {
  const gt = useGT();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <SettingsRow
      serverScoped
      settingKeys={["jocaMinimalApprovals"]}
      title={gt`Only ask for what matters`}
      description={
        <T>
          Assistants work on their own, also over files outside their folder, and ask only before
          they publish, delete, pay or write to someone new. Passwords and the app itself stay
          protected.
        </T>
      }
      control={
        <Switch
          checked={settings.jocaMinimalApprovals}
          onCheckedChange={(checked) => updateSettings({ jocaMinimalApprovals: Boolean(checked) })}
          aria-label={gt`Only ask for what matters`}
        />
      }
    />
  );
}
