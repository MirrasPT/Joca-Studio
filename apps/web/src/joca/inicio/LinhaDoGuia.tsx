// Joca Studio — «voltar a abrir o guia», em Definições → Geral e na paleta de comandos.
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { SettingsRow } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { setLocalStorageItem } from "../../hooks/useLocalStorage";
import { CHAVE_DO_PASSO, PassoGuardado } from "./passos";

export function abrirGuia(navigate: ReturnType<typeof useNavigate>): void {
  setLocalStorageItem(CHAVE_DO_PASSO, "conhecer", PassoGuardado);
  void navigate({ to: "/welcome" });
}

export function LinhaDoGuia() {
  const gt = useGT();
  const navigate = useNavigate();
  return (
    <SettingsRow
      id="joca-guide"
      title={gt`First-run guide`}
      description={gt`Go through it again: intelligence, accounts, vault and assistant.`}
      control={
        <Button size="sm" variant="outline" onClick={() => abrirGuia(navigate)}>
          {gt`Open the guide`}
        </Button>
      }
    />
  );
}
