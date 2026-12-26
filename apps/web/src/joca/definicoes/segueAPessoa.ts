import { useGT } from "gt-react";

import { settingsScopeEnvironmentLabel } from "~/components/settings/settingsScopeAxis";
import { useEnvironments } from "~/state/environments";

/** Where a choice that follows the person goes, by the names of their machines. */
export function useWhereItFollows(): string {
  const gt = useGT();
  const { environments } = useEnvironments();
  const machines = environments
    .map((machine) => settingsScopeEnvironmentLabel(machine, environments))
    .join(", ");
  return machines
    ? gt`Saved on this device and on your machines: ${{ machines }}.`
    : gt`Saved on this device and on the machines you connect.`;
}
