import { useGT } from "gt-react";

import { NotificationsSettingsPanel } from "../../components/settings/SettingsPanels";
import { SettingsPageContainer, SettingsSection } from "../../components/settings/settingsLayout";
import { LinhaDoGuia } from "../inicio/LinhaDoGuia";
import { LinhaDoRelatorio } from "../relatorio/LinhaDoRelatorio";
import { JocaOpenAtLoginRow } from "../OpenAtLoginRow";
import { BotaoExplicacao } from "./BotaoExplicacao";
import { EXPLICACOES } from "./explicacoes";
import { JocaAssistantWindowRow } from "../assistente/DefinicaoJanela";
import { JocaProatividadeRow } from "../assistente/DefinicaoProatividade";
import { JocaRotinasRow } from "../assistente/avisos/DefinicaoRotinas";
import { JocaRegrasRow } from "../assistente/regras/DefinicaoRegras";
import { JocaComputadorRows } from "../computador/DefinicaoComputador";
import { JocaTrustedPushesRow } from "../github/TrustedPushesRow";
import { JocaChatPermissionsRow } from "../permissoes/ChatsPermitidos";
import { JocaPoucasAprovacoesRow } from "../permissoes/DefinicaoDeAprovacoes";

export function PaginaJocaJanela() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.startup} />}
        id="joca-window"
        title={gt`Startup`}
      >
        <JocaOpenAtLoginRow />
      </SettingsSection>
      <SettingsSection id="joca-help" title={gt`Help`}>
        <LinhaDoGuia />
        <LinhaDoRelatorio />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function PaginaJanelaDoAssistente() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.jocaWindow} />}
        id="janela"
        title={gt`Assistant window`}
      >
        <JocaAssistantWindowRow />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function PaginaAvisos() {
  const gt = useGT();
  return (
    <NotificationsSettingsPanel>
      <SettingsSection
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.jocaNotices} />}
        id="joca-notices"
        title={gt`Notices`}
      >
        <JocaRotinasRow />
      </SettingsSection>
    </NotificationsSettingsPanel>
  );
}

export function PaginaControloDoComputador() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.jocaComputerUse} />}
        id="joca-computer-use"
        title={gt`Computer use`}
      >
        <JocaComputadorRows />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

/** The assistants' section stands before the page's own rows, and there are none. */
export function PaginaJocaMemoria() {
  return <SettingsPageContainer>{null}</SettingsPageContainer>;
}

export function PaginaJocaProatividade() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.jocaProactivity} />}
        id="joca-proactivity"
        title={gt`Proactivity`}
      >
        <JocaProatividadeRow />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function PaginaJocaRegras() {
  const gt = useGT();
  return (
    <SettingsPageContainer>
      <SettingsSection
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.jocaRules} />}
        id="joca-rules"
        title={gt`Rules`}
      >
        <JocaPoucasAprovacoesRow />
        <JocaChatPermissionsRow />
        <JocaTrustedPushesRow />
        <JocaRegrasRow />
      </SettingsSection>
    </SettingsPageContainer>
  );
}
