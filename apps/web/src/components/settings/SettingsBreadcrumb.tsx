import { jocaSettingsGroup } from "@t3tools/client-runtime/state/joca-definicoes";
import { msg, useGT, useMessages } from "gt-react";

import { settingsGroupOf } from "../../joca/definicoes/paginas";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";

const SETTINGS_LABEL = msg("Settings");

export function SettingsBreadcrumb({ pathname }: { pathname: string }) {
  const gt = useGT();
  const m = useMessages();
  const group = settingsGroupOf(pathname);

  return (
    <WorkspaceBreadcrumb ariaLabel={gt`Settings breadcrumb`}>
      {group ? (
        <>
          {/* A phone has no room for both: the page's own name stays. */}
          <WorkspaceBreadcrumbItem className="max-sm:hidden">
            {m(SETTINGS_LABEL)}
          </WorkspaceBreadcrumbItem>
          <WorkspaceBreadcrumbSeparator className="max-sm:hidden" />
        </>
      ) : null}
      <WorkspaceBreadcrumbItem current className="truncate">
        {group ? jocaSettingsGroup(group).title.en : m(SETTINGS_LABEL)}
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
