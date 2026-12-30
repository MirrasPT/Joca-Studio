// JOCA: LICENCAS
// Definições → Acerca de → Legal: a atribuição do T3 Code (licença MIT) e a porta para o texto completo,
// que está na lista de avisos da página de licenças de código aberto.
import { Link } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { jocaAttribution } from "./licenca";

export function JocaProjectLicenseRow() {
  const gt = useGT();
  return (
    <SettingsRow
      title={gt`Project license`}
      description={<span data-joca-sem-traducao>{jocaAttribution(useLocale())}</span>}
      control={
        <Button render={<Link to="/settings/open-source-licenses" />} size="sm" variant="outline">
          <T>View license</T>
        </Button>
      }
    />
  );
}
