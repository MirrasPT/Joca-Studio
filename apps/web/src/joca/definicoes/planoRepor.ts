import {
  JOCA_SETTINGS_CATALOG,
  type JocaSettingsAccess,
  type JocaSettingsGroupId,
  type JocaSettingsText,
  type JocaSettingsValue,
} from "@t3tools/client-runtime/state/joca-definicoes";
import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  JOCA_PORTABLE_CLIENT_KEYS,
  jocaPersonSetting,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import {
  type ClientSettings,
  type ClientSettingsPatch,
  DEFAULT_CLIENT_SETTINGS,
  type UnifiedSettings,
} from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";

import {
  isProjectScopedSettingKey,
  planScopedSettingsClear,
  type ScopedSettingsEnvironment,
} from "~/components/settings/scopedSettings";
import type { ResolvedSettingsScope } from "~/components/settings/settingsScope";
import { mergeEnvironmentSettings } from "~/hooks/useSettings";
import { changedRestoreRows, RESTORE_ROWS, restorePatch, type RestoreRow } from "./linhasRepor";

export interface RestoreMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** `null` while it is not connected. */
  readonly settings: ServerSettings | null;
}

/** What the page on screen changes: the button acts there and nowhere else. */
export type RestoreView =
  | { readonly kind: "device" }
  | { readonly kind: "machines"; readonly machines: ReadonlyArray<RestoreMachine> }
  | {
      readonly kind: "project";
      readonly scope: Extract<ResolvedSettingsScope, { kind: "project" | "checkout" }>;
      readonly environments: ReadonlyArray<ScopedSettingsEnvironment>;
    }
  | { readonly kind: "blocked" };

/** A row's name goes through the translator; the catalogue's options carry both languages. */
export type RestoreLabel = string | JocaSettingsText;

export interface RestoreStep {
  readonly labels: ReadonlyArray<RestoreLabel>;
  /** Where it changes: every machine of the person, this device, or the machines and project shown. */
  readonly place: "person" | "device" | "shown";
  readonly run: () => Promise<void>;
}

const portable: ReadonlySet<string> = new Set(JOCA_PORTABLE_CLIENT_KEYS);
const isServerRow = ({ keys }: RestoreRow) => keys.some((key) => key in DEFAULT_SERVER_SETTINGS);

function projectSteps(
  group: JocaSettingsGroupId,
  { scope, environments }: Extract<RestoreView, { kind: "project" }>,
  saveServer: (environmentId: EnvironmentId, patch: ServerSettingsPatch) => Promise<void>,
): ReadonlyArray<RestoreStep> {
  const settingsOf = new Map(
    environments.map(({ environmentId, serverConfig }) => [environmentId, serverConfig?.settings]),
  );
  const changedHere = (key: string) =>
    scope.members.some(({ environmentId, id }) =>
      Object.hasOwn(settingsOf.get(environmentId)?.projectSettingsOverrides[id] ?? {}, key),
    );
  const rows = RESTORE_ROWS.filter((row) => row.group === group && row.keys.some(changedHere));
  if (rows.length === 0) return [];
  const keys = rows.flatMap((row) => row.keys).filter(isProjectScopedSettingKey);
  // A project's choices are written whole, so they all leave in one go.
  const { serverWrites } = planScopedSettingsClear(scope, environments, keys);
  return [
    {
      labels: rows.map(({ label }) => label),
      place: "shown",
      run: async () => {
        for (const { environmentId, patch } of serverWrites) await saveServer(environmentId, patch);
      },
    },
  ];
}

/** One step per place: a row may hold the font, which follows the person, and its size, which does not. */
function deviceSteps(
  row: RestoreRow,
  device: ClientSettings,
  saveDevice: (patch: ClientSettingsPatch) => Promise<void>,
): ReadonlyArray<RestoreStep> {
  const step = (
    place: "person" | "device",
    label: string,
    keys: RestoreRow["keys"],
  ): RestoreStep => ({
    labels: [label],
    place,
    run: () => saveDevice(restorePatch([{ keys }]).devicePatch),
  });
  if (!row.keys.some((key) => portable.has(key))) return [step("device", row.label, row.keys)];
  const changed = row.keys.filter(
    (key) =>
      !Equal.equals(
        (device as Partial<UnifiedSettings>)[key],
        (DEFAULT_CLIENT_SETTINGS as Partial<UnifiedSettings>)[key],
      ),
  );
  const [person, here] = [true, false].map((follows) =>
    changed.filter((key) => portable.has(key) === follows),
  ) as [typeof changed, typeof changed];
  return [
    ...(person.length > 0 ? [step("person", row.label, person)] : []),
    ...(here.length > 0 ? [step("device", row.deviceLabel ?? row.label, here)] : []),
  ];
}

/** Everything in a group that differs from how the app ships, where the page shows it. */
export function planGroupRestore(input: {
  readonly group: JocaSettingsGroupId;
  readonly view: RestoreView;
  readonly device: ClientSettings;
  /** The options' own access, for one machine or for none. */
  readonly accessTo: (machine: RestoreMachine | null) => JocaSettingsAccess;
  readonly saveServer: (environmentId: EnvironmentId, patch: ServerSettingsPatch) => Promise<void>;
  readonly saveDevice: (patch: ClientSettingsPatch) => Promise<void>;
}): ReadonlyArray<RestoreStep> {
  const { group, view, device, accessTo, saveServer, saveDevice } = input;
  if (view.kind === "blocked") return [];
  if (view.kind === "project") return projectSteps(group, view, saveServer);
  const machines = view.kind === "machines" ? view.machines : [];

  const deviceRows = changedRestoreRows(
    group,
    mergeEnvironmentSettings(DEFAULT_SERVER_SETTINGS, device),
  )
    .filter((row) => !isServerRow(row))
    .flatMap((row) => deviceSteps(row, device, saveDevice));

  const changedOn = machines.map((machine) => ({
    machine,
    rows: changedRestoreRows(
      group,
      mergeEnvironmentSettings(machine.settings ?? DEFAULT_SERVER_SETTINGS, device),
    ).filter(isServerRow),
  }));
  const machineRows = RESTORE_ROWS.flatMap((row): ReadonlyArray<RestoreStep> => {
    const targets = changedOn.filter(({ rows }) => rows.includes(row));
    if (targets.length === 0) return [];
    return [
      {
        labels: [row.label],
        place: "shown",
        run: async () => {
          for (const { machine } of targets) {
            await saveServer(machine.environmentId, restorePatch([row]).machinePatch);
          }
        },
      },
    ];
  });

  const options = JOCA_SETTINGS_CATALOG.filter((section) => section.groupId === group)
    .flatMap((section) => section.options)
    .filter(
      (option): option is JocaSettingsValue =>
        option.kind === "value" && option.restore === "with-group",
    )
    .flatMap((option): ReadonlyArray<RestoreStep> => {
      // A device setting may be one of those that follow the person.
      const place =
        jocaPersonSetting(option.key) !== undefined
          ? "person"
          : option.scope === "device"
            ? "device"
            : "shown";
      const accesses = (place === "shown" ? machines : [machines[0] ?? null])
        .map(accessTo)
        .filter(
          (access) =>
            option.availability(access) === "available" &&
            !Equal.equals(option.read(access), option.defaultValue),
        );
      if (accesses.length === 0) return [];
      return [
        {
          labels: [option.title],
          place,
          run: async () => {
            for (const access of accesses) await option.reset(access);
          },
        },
      ];
    });

  return [...deviceRows, ...machineRows, ...options];
}
