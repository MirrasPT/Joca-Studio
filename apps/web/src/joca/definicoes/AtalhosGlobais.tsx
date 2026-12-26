import {
  JOCA_SETTINGS_CATALOG,
  type JocaSettingsAccess,
} from "@t3tools/client-runtime/state/joca-definicoes";
import {
  type ClientSettings,
  isJocaShortcutKey,
  isModifierPairShortcut,
  KeybindingShortcut,
  type SnapShotShortcut,
} from "@t3tools/contracts";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useMessages } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";

import { SnapShotShortcutKeys } from "~/components/desktop/SnapShotShortcutKeys";
import { commandLabel, type KeybindingRow } from "~/components/settings/KeybindingsSettings.logic";
import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { useClientSettings } from "~/hooks/useSettings";
import type { MessageResolver } from "~/i18n/messages";
import { shortcutConflictKey } from "~/keybindings";
import { getDesktopSnapShotBridge } from "~/lib/desktopSnapShot";
import { formatSnapShotShortcutLabel, sameSnapShotShortcut } from "~/lib/snapShotShortcut";
import { isMacPlatform } from "~/lib/utils";
import { ponteDoAssistente } from "../assistente/ponte";
import { settingsGroupPath } from "./paginas";
import { settingsLocation, type SettingsLocation } from "./rotas";
import { useJocaSettingsAccess } from "./useAcessoDefinicoes";

/** A shortcut that works in any program. It is set in its own area and listed with the others. */
export interface GlobalShortcut {
  readonly id: string;
  readonly title: string;
  /** `null` while it has no keys. */
  readonly shortcut: SnapShotShortcut | null;
  readonly location: SettingsLocation;
}

const isShortcut = Schema.is(KeybindingShortcut);
const noModifiers = {
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  modKey: false,
};

export function globalShortcuts(
  access: JocaSettingsAccess,
  device: Pick<
    ClientSettings,
    "jocaAssistantWindowEnabled" | "snapShotEnabled" | "snapShotShortcut"
  >,
  desktop: { readonly capture: boolean; readonly assistantWindow: boolean },
  platform = navigator.platform,
): ReadonlyArray<GlobalShortcut> {
  const list: GlobalShortcut[] = JOCA_SETTINGS_CATALOG.flatMap((section) =>
    section.options.flatMap((option) => {
      if (option.kind !== "value" || !isJocaShortcutKey(option.key)) return [];
      if (option.availability(access) === "hidden") return [];
      const value = option.read(access);
      return [
        {
          id: option.key,
          title: option.title.en,
          shortcut: isShortcut(value) ? value : null,
          location: { to: settingsGroupPath(section.groupId), hash: option.targetId },
        },
      ];
    }),
  );
  if (desktop.capture && device.snapShotEnabled) {
    list.push({
      id: "snapShotShortcut",
      title: msg("Capture shortcut"),
      shortcut: device.snapShotShortcut,
      location: settingsLocation("/settings/snap-shot"),
    });
  }
  if (desktop.assistantWindow && device.jocaAssistantWindowEnabled) {
    list.push({
      id: "assistantWindow",
      title: msg("Talk to the assistant"),
      shortcut: { ...noModifiers, key: " ", altKey: true, ctrlKey: !isMacPlatform(platform) },
      location: settingsLocation("/settings/assistant-window"),
    });
  }
  return list;
}

export function useGlobalShortcuts(): ReadonlyArray<GlobalShortcut> {
  const access = useJocaSettingsAccess();
  return globalShortcuts(access, useClientSettings(), {
    capture: getDesktopSnapShotBridge() !== undefined,
    assistantWindow: ponteDoAssistente() !== undefined,
  });
}

/** The shortcuts of any program that already use the keys of one inside the app. */
export function takenShortcutLabels(
  taken: ReadonlyArray<GlobalShortcut>,
  key: string,
  when: string,
  resolve: MessageResolver,
  platform = navigator.platform,
): ReadonlyArray<string> {
  const shortcut = when === "false" ? null : parseKeybindingShortcut(key);
  if (!shortcut) return [];
  return taken
    .filter((other) => other.shortcut && sameSnapShotShortcut(other.shortcut, shortcut, platform))
    .map(({ title }) => resolve(title));
}

/** Everything else on the keys of one that works in any program. */
export function globalShortcutConflicts(
  current: GlobalShortcut,
  shortcuts: ReadonlyArray<GlobalShortcut>,
  rows: ReadonlyArray<Pick<KeybindingRow, "command" | "when" | "binding">>,
  resolve: MessageResolver,
  platform = navigator.platform,
): ReadonlyArray<string> {
  const { shortcut } = current;
  if (shortcut === null) return [];
  const labels = shortcuts
    .filter(
      (other) =>
        other.id !== current.id &&
        other.shortcut !== null &&
        sameSnapShotShortcut(other.shortcut, shortcut, platform),
    )
    .map(({ title }) => resolve(title));
  if (!isModifierPairShortcut(shortcut)) {
    const keys = shortcutConflictKey(shortcut, platform);
    for (const { binding, command, when } of rows) {
      if (binding && when !== "false" && shortcutConflictKey(binding.shortcut, platform) === keys) {
        labels.push(commandLabel(command, resolve));
      }
    }
  }
  return [...new Set(labels)];
}

export function AtalhosGlobais({
  shortcuts,
  rows,
}: {
  readonly shortcuts: ReadonlyArray<GlobalShortcut>;
  readonly rows: ReadonlyArray<KeybindingRow>;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  if (shortcuts.length === 0) return null;
  return (
    <SettingsSection id="keybindings-global" title={gt`In any program`}>
      {shortcuts.map((shortcut) => {
        const title = m(shortcut.title);
        const conflicts = globalShortcutConflicts(shortcut, shortcuts, rows, m);
        return (
          <SettingsRow
            key={shortcut.id}
            title={title}
            description={
              conflicts.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 text-warning">
                  <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                  {gt`Same keys as ${{ commands: conflicts.join(", ") }}. Change one of them.`}
                </span>
              ) : (
                gt`Works even with the app behind other windows. Only on this computer.`
              )
            }
            control={
              <div className="flex items-center gap-2">
                {shortcut.shortcut ? (
                  <>
                    <SnapShotShortcutKeys shortcut={shortcut.shortcut} />
                    <span className="sr-only">
                      {formatSnapShotShortcutLabel(shortcut.shortcut)}
                    </span>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    <T>No keys</T>
                  </span>
                )}
                <Button
                  size="xs"
                  variant="outline"
                  aria-label={gt`Change ${{ setting: title }}`}
                  onClick={() => void navigate({ ...shortcut.location })}
                >
                  <T>Change</T>
                </Button>
              </div>
            }
          />
        );
      })}
    </SettingsSection>
  );
}
