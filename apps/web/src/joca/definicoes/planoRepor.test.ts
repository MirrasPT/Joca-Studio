import {
  JOCA_SETTINGS_CATALOG,
  JOCA_SETTINGS_GROUPS,
  type JocaSettingsAccess,
  type JocaSettingsGroupId,
  type JocaSettingsValue,
} from "@t3tools/client-runtime/state/joca-definicoes";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  JOCA_PORTABLE_CLIENT_KEYS,
  jocaPersonSettings,
  ProjectId,
  type ServerSettings,
} from "@t3tools/contracts";
import { type ClientSettings, DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { RESTORE_ROWS } from "./linhasRepor";
import {
  planGroupRestore,
  type RestoreMachine,
  type RestoreStep,
  type RestoreView,
} from "./planoRepor";

const desk = EnvironmentId.make("desk");
const vps = EnvironmentId.make("vps");
const machine = (
  environmentId: EnvironmentId,
  settings: Partial<ServerSettings> = {},
): RestoreMachine => ({
  environmentId,
  label: environmentId,
  settings: { ...DEFAULT_SERVER_SETTINGS, ...settings },
});

/** Runs the button's whole plan and gives back everything it wrote. */
async function restore(
  group: JocaSettingsGroupId,
  view: RestoreView,
  options: { device?: Partial<ClientSettings>; person?: Record<string, unknown> } = {},
) {
  const device = { ...DEFAULT_CLIENT_SETTINGS, ...options.device };
  const wrote: Array<{ readonly where: string; readonly patch: object }> = [];
  const write = (where: string) => async (patch: object) => {
    wrote.push({ where, patch });
  };
  const accessTo = (at: RestoreMachine | null): JocaSettingsAccess => ({
    client: device,
    server: at?.settings ?? null,
    person: { ...jocaPersonSettings({}), ...options.person },
    updateClient: write("device"),
    updateServer: write(at?.environmentId ?? "none"),
    updatePerson: write("person"),
  });
  const steps = planGroupRestore({
    group,
    view,
    device,
    accessTo,
    saveServer: (environmentId, patch) => write(environmentId)(patch),
    saveDevice: write("device"),
  });
  const ran: Array<{ readonly step: RestoreStep; readonly wrote: typeof wrote }> = [];
  for (const step of steps) {
    const before = wrote.length;
    await step.run();
    ran.push({ step, wrote: wrote.slice(before) });
  }
  return { steps, ran, wrote, keys: wrote.flatMap(({ patch }) => Object.keys(patch)) };
}

const machines = (...list: ReadonlyArray<RestoreMachine>): RestoreView => ({
  kind: "machines",
  machines: list,
});
const quiet = { jocaQuietHours: { start: "22:00", end: "07:00" } };

/** Another value than the one it ships with. The plan only compares and never reads inside. */
const changedFrom = (value: unknown) =>
  typeof value === "boolean" ? !value : typeof value === "number" ? value + 1 : "changed";

describe("Restore defaults of a group", () => {
  // Outside the desktop app the dictation options are hidden and would leave the plan by that alone.
  beforeEach(() => {
    vi.stubGlobal("jocaDesktop", { vozFora: { supported: true } });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("says where each thing changes, for every row and option there is", async () => {
    const follows: ReadonlySet<string> = new Set(JOCA_PORTABLE_CLIENT_KEYS);
    const values = JOCA_SETTINGS_CATALOG.flatMap(({ options }) => options).filter(
      (option): option is JocaSettingsValue => option.kind === "value",
    );
    const keys = new Set<string>([
      ...RESTORE_ROWS.flatMap((row) => row.keys),
      ...values.map(({ key }) => key),
    ]);
    const change = (settings: object) =>
      Object.fromEntries(
        Object.entries(settings).flatMap(([key, value]) =>
          keys.has(key) ? [[key, changedFrom(value)]] : [],
        ),
      );
    const seen = new Set<string>();
    for (const { id } of JOCA_SETTINGS_GROUPS) {
      const { ran } = await restore(
        id,
        machines(machine(desk, change(DEFAULT_SERVER_SETTINGS) as never)),
        { device: change(DEFAULT_CLIENT_SETTINGS), person: change(jocaPersonSettings({})) },
      );
      for (const { step, wrote } of ran) {
        const places = wrote.flatMap(({ where, patch }) =>
          Object.keys(patch).map((key) => {
            seen.add(key);
            return where === "person" || (where === "device" && follows.has(key))
              ? "person"
              : where === "device"
                ? "device"
                : "shown";
          }),
        );
        expect(new Set(places), JSON.stringify(step.labels)).toEqual(new Set([step.place]));
      }
    }
    expect([...seen]).toEqual(
      expect.arrayContaining(["fontFamilySans", "fontSizeInterface", "jocaGlobalVoiceShortcut"]),
    );
  });

  it("names the font and its size apart, and only the one that changed", async () => {
    const placesOf = async (device: Partial<ClientSettings>) =>
      (await restore("general", machines(machine(desk)), { device })).steps.map(
        ({ place, labels }) => [place, labels.length],
      );
    expect(await placesOf({ fontFamilySans: "Georgia" })).toEqual([["person", 1]]);
    expect(await placesOf({ fontSizeInterface: 18 })).toEqual([["device", 1]]);
    const { steps } = await restore("general", machines(machine(desk)), {
      device: { fontFamilySans: "Georgia", fontSizeInterface: 18 },
    });
    expect(steps.map(({ place }) => place)).toEqual(["person", "device"]);
    expect(steps[0]!.labels).not.toEqual(steps[1]!.labels);
  });

  it("never deletes what the person keeps, whatever group it is", async () => {
    const values = JOCA_SETTINGS_CATALOG.flatMap(({ options }) => options).filter(
      (option): option is JocaSettingsValue => option.kind === "value",
    );
    const alone = values.filter(({ restore: rule }) => rule === "on-its-own").map(({ key }) => key);
    expect(alone).toEqual(
      expect.arrayContaining([
        "jocaVoiceHistoryDays",
        "jocaVoiceHistoryLimitMb",
        "jocaMonthlyBudget",
      ]),
    );
    for (const { id } of JOCA_SETTINGS_GROUPS) {
      const { keys } = await restore(
        id,
        machines(machine(desk, { usageHistoryRetentionDays: 3 } as never)),
        {
          device: { jocaVoiceHistoryDays: 0, jocaVoiceHistoryLimitMb: 20_000 },
          person: { ...quiet, jocaMonthlyBudget: { amountMinor: 500 } },
        },
      );
      for (const key of [...alone, "usageHistoryRetentionDays"]) {
        expect(keys, `${id}: ${key}`).not.toContain(key);
      }
    }
  });

  it("changes the machine on screen and no other", async () => {
    const shown = machine(vps, { jocaProactivity: "off" } as never);
    const { wrote } = await restore("assistants", machines(shown));
    expect(new Set(wrote.map(({ where }) => where))).toEqual(new Set([vps]));
  });

  it("puts the quiet hours back once, for the person", async () => {
    const { wrote, steps } = await restore("notifications", machines(machine(desk)), {
      person: quiet,
    });
    expect(wrote).toEqual([
      { where: "person", patch: { jocaQuietHours: null, jocaQuietTimeZone: null } },
    ]);
    expect(steps).toHaveLength(1);
  });

  it("does nothing while the machine is off", async () => {
    expect((await restore("notifications", { kind: "blocked" })).steps).toEqual([]);
  });

  it("takes only what the project changed out of the project", async () => {
    const projectId = ProjectId.make("shop");
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: { [projectId]: { defaultThreadEnvMode: "worktree" } },
    } as ServerSettings;
    const scope = {
      kind: "project",
      members: [{ environmentId: desk, id: projectId }],
      environmentIds: [desk],
      environmentId: null,
      label: "Shop",
    };
    const view = {
      kind: "project",
      scope,
      environments: [
        {
          environmentId: desk,
          label: "Desk",
          connection: { phase: "connected" },
          serverConfig: { settings },
        },
      ],
    } as unknown as RestoreView;
    const { wrote, steps } = await restore("chats", view, { device: { chatWidth: "full" } });
    expect(steps.map(({ labels }) => labels)).toEqual([["New thread mode"]]);
    expect(wrote).toHaveLength(1);
    expect(wrote[0]).toMatchObject({ where: desk });
    expect(wrote[0]?.patch).not.toHaveProperty("defaultThreadEnvMode");
    expect((await restore("general", view, { device: { chatWidth: "full" } })).steps).toEqual([]);
  });
});
