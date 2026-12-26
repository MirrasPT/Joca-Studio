import type { JocaSettingsGroupId } from "@t3tools/client-runtime/state/joca-definicoes";
import type { ClientSettingsPatch } from "@t3tools/contracts/settings";
import { msg, T, useGT, useMessages } from "gt-react";
import { RotateCcwIcon } from "lucide-react";
import { useId, useState } from "react";

import {
  isConnectedWithConfig,
  type ScopedSettingsEnvironment,
} from "~/components/settings/scopedSettings";
import { useSettingsScope } from "~/components/settings/SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "~/components/settings/settingsScopeAxis";
import { SETTINGS_DEVICE_ONLY_PATHS } from "~/components/settings/SettingsScopeSentence";
import { useRenderedSettingsPathname } from "~/components/settings/useRenderedSettingsPathname";
import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { localSidebarRowLayoutSetAt } from "~/hooks/useDefaultTheme";
import { useHiddenNavigationEntries } from "~/hooks/useHiddenNavigationEntries";
import {
  DEFAULT_RESIZE_IMAGE_ATTACHMENTS,
  useResizeImageAttachments,
} from "~/hooks/useResizeImageAttachments";
import { persistClientSettingsUpdate, useClientSettings } from "~/hooks/useSettings";
import { readThemeHalves, useTheme } from "~/hooks/useTheme";
import { ensureLocalApi } from "~/localApi";
import { useEnvironments } from "~/state/environments";
import { jocaRestoreTheme } from "../defaults";
import { textoDoEcra } from "../i18n/texto";
import { inLanguage, personSync, usePersonSettings } from "./pessoa";
import {
  planGroupRestore,
  type RestoreLabel,
  type RestoreStep,
  type RestoreView,
} from "./planoRepor";
import { useAssistantsMachine, useSaveServerSettings } from "./useAcessoDefinicoes";

const HOME_GROUPS: ReadonlySet<JocaSettingsGroupId> = new Set(["assistants", "notifications"]);

/** The machines, or the project, whose values the page on screen shows; and why it cannot act. */
function useRestoreView(group: JocaSettingsGroupId): {
  readonly view: RestoreView;
  readonly machines: string;
  readonly project: string | null;
  readonly blocked: string | null;
} {
  const gt = useGT();
  const { scope, environments, connectedEnvironments, configPending } = useSettingsScope();
  const all = useEnvironments().environments;
  const homeId = useAssistantsMachine();
  const pathname = useRenderedSettingsPathname();
  // Two machines can share a name, and then the page tells them apart by address.
  const names = (list: ReadonlyArray<(typeof all)[number]>) =>
    list.map((machine) => settingsScopeEnvironmentLabel(machine, all)).join(", ");
  const machinesView = (list: ReadonlyArray<ScopedSettingsEnvironment>): RestoreView => ({
    kind: "machines",
    machines: list.map(({ environmentId, label, serverConfig }) => ({
      environmentId,
      label,
      settings: serverConfig?.settings ?? null,
    })),
  });
  const stopped = (machines: string, reason: string) => ({
    view: { kind: "blocked" } as const,
    machines,
    project: null,
    blocked: reason,
  });
  // The assistants' own settings live on the machine they work on, not always this one.
  if (HOME_GROUPS.has(group)) {
    const home = all.find(({ environmentId }) => environmentId === homeId);
    if (home === undefined) {
      return { view: { kind: "device" }, machines: "", project: null, blocked: null };
    }
    return isConnectedWithConfig(home)
      ? { view: machinesView([home]), machines: names([home]), project: null, blocked: null }
      : stopped(names([home]), gt`${{ machine: names([home]) }} is off. Connect it to restore.`);
  }
  if (SETTINGS_DEVICE_ONLY_PATHS.has(pathname)) {
    return { view: { kind: "device" }, machines: "", project: null, blocked: null };
  }
  if (scope.kind === "unavailable") return stopped("", scope.message);
  if (connectedEnvironments.length === 0) {
    const machines = names(environments);
    return stopped(
      machines,
      configPending || machines === ""
        ? gt`No machine is connected.`
        : gt`${{ machine: machines }} is off. Connect it to restore.`,
    );
  }
  if (scope.kind === "project" || scope.kind === "checkout") {
    return {
      view: { kind: "project", scope, environments: connectedEnvironments },
      machines: names(connectedEnvironments),
      project: scope.label,
      blocked: null,
    };
  }
  return {
    view: machinesView(connectedEnvironments),
    machines: names(connectedEnvironments),
    project: null,
    blocked: null,
  };
}

/** Unlike the everyday save, this one says when the device could not keep the change. */
const saveDevice = async (patch: ClientSettingsPatch) => {
  await persistClientSettingsUpdate((settings) => ({
    ...settings,
    ...patch,
    ...("sidebarRowLayout" in patch ? { sidebarRowLayoutSetAt: localSidebarRowLayoutSetAt() } : {}),
  }));
};

function useGroupRestore(
  group: JocaSettingsGroupId,
  view: RestoreView,
): ReadonlyArray<RestoreStep> {
  const device = useClientSettings();
  const person = usePersonSettings();
  const saveServer = useSaveServerSettings();
  const [hiddenEntries, setHiddenEntries] = useHiddenNavigationEntries();
  const [resizeImages, setResizeImages] = useResizeImageAttachments();
  const theme = jocaRestoreTheme(useTheme());

  const steps: Array<RestoreStep> = [
    ...planGroupRestore({
      group,
      view,
      device,
      accessTo: (machine) => ({
        client: device,
        server: machine?.settings ?? null,
        person,
        updateClient: saveDevice,
        updateServer: (patch) => saveServer(machine?.environmentId ?? null, patch),
        updatePerson: personSync.change,
      }),
      saveServer,
      saveDevice,
    }),
  ];
  // A project keeps none of what follows: it belongs to this device.
  if (view.kind === "project" || view.kind === "blocked") return steps;
  if (group === "chats" && resizeImages !== DEFAULT_RESIZE_IMAGE_ATTACHMENTS) {
    steps.push({
      labels: [msg("Resize image attachments")],
      place: "device",
      run: async () => setResizeImages(DEFAULT_RESIZE_IMAGE_ATTACHMENTS),
    });
  }
  if (group !== "general") return steps;
  if (hiddenEntries.length > 0) {
    steps.push({
      labels: [msg("Navigation entries")],
      place: "device",
      run: async () => setHiddenEntries([]),
    });
  }
  if (theme.theme !== "system" || !theme.followSystem || theme.themeHalves !== null) {
    steps.push({
      labels: [msg("Theme")],
      place: "device",
      run: async () => {
        const previous = theme.theme;
        const halves = readThemeHalves();
        // The base goes first: restoring it clears the mix.
        const restored =
          theme.setTheme("system") &&
          (readThemeHalves() === null || theme.clearThemeHalves()) &&
          theme.setFollowSystem(true);
        if (restored) return;
        theme.setTheme(previous);
        if (halves?.light) theme.setThemeHalf("light", halves.light);
        if (halves?.dark) theme.setThemeHalf("dark", halves.dark);
        throw new Error("The theme was not saved.");
      },
    });
  }
  return steps;
}

export function BotaoReporGrupo({
  group,
  onRestored,
}: {
  readonly group: JocaSettingsGroupId;
  readonly onRestored: () => void;
}) {
  const gt = useGT();
  const reasonId = useId();
  const { view, machines, project, blocked } = useRestoreView(group);
  const steps = useGroupRestore(group, view);
  const [restoring, setRestoring] = useState(false);
  const m = useMessages();
  const nameOf = (label: RestoreLabel) =>
    typeof label === "string" ? textoDoEcra(m(label)) : inLanguage(label);

  const listed = (place: RestoreStep["place"]) =>
    steps
      .filter((step) => step.place === place)
      .flatMap(({ labels }) => labels.map(nameOf))
      .join(", ");

  const restore = async () => {
    const [shown, person, here] = [listed("shown"), listed("person"), listed("device")];
    const confirmed = await ensureLocalApi().dialogs.confirm(
      [
        gt`Restore default settings?`,
        ...(shown && project !== null
          ? [
              gt`Only what was changed in the project ${{ project }}, on ${{ machines }}: ${{ settings: shown }}.`,
            ]
          : shown
            ? [gt`On ${{ machines }}: ${{ settings: shown }}.`]
            : []),
        ...(person ? [gt`On all your machines: ${{ settings: person }}.`] : []),
        ...(here ? [gt`Only on this device: ${{ settings: here }}.`] : []),
      ].join("\n"),
      { variant: "destructive" },
    );
    if (!confirmed) return;
    setRestoring(true);
    const failed: string[] = [];
    // One at a time: several of them write the same settings file.
    for (const step of steps) {
      try {
        await step.run();
      } catch {
        failed.push(...step.labels.map(nameOf));
      }
    }
    setRestoring(false);
    onRestored();
    if (failed.length === 0) return;
    toastManager.add({
      type: "error",
      title: gt`Some settings were not restored`,
      description: gt`Still changed: ${{ settings: failed.join(", ") }}. Try again.`,
    });
  };

  return (
    <>
      {blocked === null ? null : (
        <Tooltip>
          <TooltipTrigger
            render={
              <span id={reasonId} className="max-w-64 truncate text-muted-foreground text-xs" />
            }
          >
            {blocked}
          </TooltipTrigger>
          <TooltipPopup>{blocked}</TooltipPopup>
        </Tooltip>
      )}
      <Button
        size="xs"
        variant="ghost"
        disabled={blocked !== null || steps.length === 0 || restoring}
        aria-describedby={blocked === null ? undefined : reasonId}
        onClick={() => void restore()}
      >
        <RotateCcwIcon className="size-3.5" />
        <span className="max-sm:sr-only">
          <T>Restore defaults</T>
        </span>
      </Button>
    </>
  );
}
