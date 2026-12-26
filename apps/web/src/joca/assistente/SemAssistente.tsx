import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { useServerConfigs } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useCasaDoJoca } from "./casa";

/** Stands in for an assistant's setting that cannot show here: why, and what to do about it. */
export function SemAssistente({ title }: { readonly title: string }) {
  const gt = useGT();
  const casa = useCasaDoJoca();
  const local = useAtomValue(localEnvironmentIdAtom);
  const configs = useServerConfigs();
  if (casa.tipo === "fora") {
    return (
      <SettingsRow
        title={title}
        description={gt`Your assistant lives on ${{ machine: casa.host.label }}, which isn’t connected. Connect to it and this shows up here.`}
        control={
          <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
            <T>See computers</T>
          </Button>
        }
      />
    );
  }
  const known = local === null || configs.has(local);
  return (
    <SettingsRow
      title={title}
      description={
        known
          ? gt`This computer has no assistant folder yet, because the app keeps its data inside a code project. Start the app with its data in a normal folder and this shows up here.`
          : gt`Loading…`
      }
    />
  );
}
