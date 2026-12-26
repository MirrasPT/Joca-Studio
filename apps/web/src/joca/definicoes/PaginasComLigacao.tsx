import { useSearch } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { ConnectionsSettings } from "~/components/settings/ConnectionsSettings";
import { ProviderSettingsPanel } from "~/components/settings/ProviderSettingsPanel";
import { ScheduledTasksSettings } from "~/components/settings/ScheduledTasksSettings";
import { SettingsLoadingNotice, SettingsPageContainer } from "~/components/settings/settingsLayout";
import { useSettingsScope } from "~/components/settings/SettingsScopeContext";

export function PaginaMaquinas() {
  return <ConnectionsSettings view="environments" />;
}

export function PaginaAcesso() {
  return <ConnectionsSettings view="access" />;
}

/** Links name the routine to open, so the page reads them from its group's address. */
export function PaginaRotinas() {
  const target = useSearch({ from: "/_chat/settings/assistants" });
  return <ScheduledTasksSettings {...target} />;
}

export function PaginaContas() {
  const target = useSearch({ from: "/_chat/settings/intelligence" });
  const { environment, scope, configPending } = useSettingsScope();
  const gt = useGT();
  if (!environment && configPending) {
    return (
      <SettingsPageContainer>
        <SettingsLoadingNotice />
      </SettingsPageContainer>
    );
  }
  if (!environment) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {scope.kind === "environment"
          ? gt`Reconnect ${{ label: scope.label }} to set up its providers.`
          : gt`Connect an environment to set up its providers.`}
      </p>
    );
  }
  return (
    <ProviderSettingsPanel
      environmentId={environment.environmentId}
      {...(target.instanceId ? { instanceId: target.instanceId } : {})}
      projectIds={
        scope.kind === "project" || scope.kind === "checkout"
          ? scope.members
              .filter((member) => member.environmentId === environment.environmentId)
              .map((member) => member.id)
          : []
      }
      scoped
    />
  );
}
