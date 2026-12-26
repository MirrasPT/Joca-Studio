// Joca Studio — a linha de «Dizer que algo falhou», em Definições.
import { useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { abrirRelatorio } from "./DialogoRelatorio";

export function LinhaDoRelatorio() {
  const gt = useGT();
  return (
    <SettingsRow
      id="joca-report"
      title={gt`Something went wrong?`}
      description={gt`Prepare a report you can read before you share it.`}
      control={
        <Button size="sm" variant="outline" onClick={abrirRelatorio}>
          {gt`Report a problem`}
        </Button>
      }
    />
  );
}
