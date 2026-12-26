import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import type { ProviderWorkspaceSnapshotRefreshState } from "../providerSkills.ts";
import {
  createFolderSkillScanAtomFamily,
  createSkillSwitch,
  skillLostWith,
  skillMatches,
  skillsOffFor,
  skillsOnMachine,
  skillsToGive,
  skillTitle,
  withoutSkillsOff,
} from "./jocaSkills.ts";

const plugin = { name: "vercel:deploy", path: "C:\\plugins\\vercel\\skills\\deploy\\SKILL.md" };
const own = (origin: string | null | undefined, changed = false) => ({
  name: "deploy",
  description: "",
  path: "C:\\casa\\bia\\.agents\\skills\\deploy\\SKILL.md",
  ...(origin === undefined ? {} : { origin, changed }),
});

it("lists a plugin's skill once when the assistant already has a copy of it", () => {
  const other = { name: "deploy", path: "C:\\skills\\deploy\\SKILL.md" };
  expect(skillsToGive([own("c:/plugins/vercel/skills/deploy/SKILL.md")], [plugin, other])).toEqual([
    other,
  ]);
  // From before the origin was kept: the name is all there is to go by.
  expect(skillsToGive([own(null)], [plugin])).toEqual([]);
  expect(skillsToGive([own(undefined)], [plugin])).toEqual([]);
});

it("says what taking a skill away loses", () => {
  expect(skillLostWith(own(plugin.path), [plugin])).toBeNull();
  expect(skillLostWith(own(plugin.path, true), [plugin])).toBe("changed");
  expect(skillLostWith(own(plugin.path), [])).toBe("only-copy");
});

it("reads a technical name as words, and finds it by either or by what it does", () => {
  expect(skillTitle("vercel:deploy-app")).toEqual({ title: "Deploy app", plugin: "Vercel" });
  expect(skillTitle("faturas_do_mes")).toEqual({ title: "Faturas do mes", plugin: null });
  const texts = ["vercel:deploy-app", "Põe o site em produção"] as const;
  for (const search of ["", "deploy app", "vercel:deploy", "producao site"]) {
    expect(skillMatches(search, ...texts), search).toBe(true);
  }
  expect(skillMatches("deploy fatura", ...texts)).toBe(false);
});

it("two skills switched off in a hurry both stay off", async () => {
  let onMachine: ReadonlyArray<string> = [];
  const shown: ReadonlyArray<string> = [];
  const answers: Array<() => void> = [];
  const change = createSkillSwitch({
    // The screen still shows what there was before the first change.
    current: () => shown,
    save: async (disabled) => {
      await new Promise<void>((resolve) => answers.push(resolve));
      onMachine = disabled;
      return { _tag: "Success" };
    },
  });
  const first = change("faturas", false);
  const second = change("recibos", false);
  await expect.poll(() => answers.length).toBe(1);
  answers[0]!();
  await first;
  await expect.poll(() => answers.length).toBe(2);
  answers[1]!();
  await second;
  expect(onMachine).toEqual(["faturas", "recibos"]);
});

it("leaves out of a chat's menu what the machine or the project switched off", () => {
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    disabledSkills: ["Faturas", "recibos"],
    projectSettingsOverrides: { [ProjectId.make("p")]: { disabledSkills: { recibos: false } } },
  };
  const menu = [{ name: "faturas" }, { name: "recibos" }, { name: "ferias" }];
  const offered = (project: ProjectId | null) =>
    withoutSkillsOff(menu, skillsOffFor(settings, project)).map(({ name }) => name);
  expect(offered(null)).toEqual(["ferias"]);
  expect(offered(ProjectId.make("p"))).toEqual(["recibos", "ferias"]);
  expect(skillsOffFor(null, null)).toEqual([]);
});

it("lists a person's skill in the settings page, and one an agent turns off only when it can be turned on", () => {
  const skills = skillsOnMachine(
    [
      {
        skills: [
          { name: "arrumar-recibos", enabled: true, description: "Arruma." },
          { name: "do-agente", enabled: false },
          { name: "desligada", enabled: false },
        ],
      },
    ],
    [],
    ["Desligada"],
  );
  expect(skills.map(({ name, on }) => [name, on])).toEqual([
    ["arrumar-recibos", true],
    ["desligada", false],
  ]);
});

it("asks every agent of the machine for the folder's skills, and says when they are done", () => {
  const asked: Array<string> = [];
  const state = (requestedAt: number | null): ProviderWorkspaceSnapshotRefreshState => ({
    requestedAt,
    retryNotBefore: null,
    failedAttempts: 0,
    hadSnapshot: requestedAt === null,
    snapshotPending: false,
  });
  const scans = new Map<string, Atom.Writable<ProviderWorkspaceSnapshotRefreshState>>();
  const scanning = createFolderSkillScanAtomFamily({
    providers: Atom.family((_: EnvironmentId) =>
      Atom.make([
        { instanceId: "claude", enabled: true, installed: true },
        { instanceId: "codex", enabled: true, installed: true },
        { instanceId: "off", enabled: false, installed: true },
      ] as unknown as ReadonlyArray<ServerProvider>),
    ),
    scan: ({ instanceId }: { readonly instanceId: ProviderInstanceId }) => {
      const found = scans.get(instanceId) ?? Atom.make(state(instanceId === "codex" ? 1 : null));
      if (!scans.has(instanceId)) asked.push(instanceId);
      scans.set(instanceId, found);
      return found;
    },
  });
  const registry = AtomRegistry.make();
  const atom = scanning({ environmentId: EnvironmentId.make("env"), cwd: "/chats" });
  const stop = registry.mount(atom);
  expect(asked).toEqual(["claude", "codex"]);
  expect(registry.get(atom)).toBe(true);
  registry.set(scans.get("codex")!, state(null));
  expect(registry.get(atom)).toBe(false);
  stop();
});
