/** What the skills screens share on web and mobile. Texts resolve on the screen and are translated in `../joca/textos/skills.ts`. */
import {
  type EnvironmentId,
  type JocaAssistantSkillsResult,
  type JocaMemoryThreat,
  type JocaSkillAccess,
  type JocaSkillPreview,
  type JocaSkillsExplainInput,
  type JocaSkillSource,
  type JocaSkillsResult,
  type JocaSkillVersion,
  type ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  WS_METHODS,
} from "@t3tools/contracts";
import { isSkillDisabled } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { Atom } from "effect/reactivity";
import { msg, type Msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  isProviderWorkspaceSnapshotScanning,
  type ProviderWorkspaceSnapshotRefreshState,
} from "../providerSkills.ts";
import { createEnvironmentRpcCommand } from "./runtime.ts";

/** Downloading a skill, or having every description put in plain words, takes longer than a click. */
export const JOCA_SKILLS_TIMEOUT_MS = 120_000;

export function createJocaSkillsCommands<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    read: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skills-read",
      tag: WS_METHODS.jocaSkillsRead,
    }),
    preview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skill-preview",
      tag: WS_METHODS.jocaSkillPreview,
    }),
    install: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skill-install",
      tag: WS_METHODS.jocaSkillInstall,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skill-remove",
      tag: WS_METHODS.jocaSkillRemove,
    }),
    goBack: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skill-go-back",
      tag: WS_METHODS.jocaSkillGoBack,
    }),
    explain: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skills-explain",
      tag: WS_METHODS.jocaSkillsExplain,
    }),
    ask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:skill-ask",
      tag: WS_METHODS.jocaSkillAsk,
    }),
  };
}

export interface SkillOnMachine {
  readonly name: string;
  /** In its author's words. */
  readonly description: string;
  readonly on: boolean;
  /** Installed by the app, so the app may delete it. The others belong to the person. */
  readonly fromApp: boolean;
  /** Changed by hand since the app installed it. */
  readonly changed: boolean;
  readonly previous: ReadonlyArray<JocaSkillVersion>;
}

/** The skills off for a chat of a project: the machine's switches, with the project's on top. */
export const skillsOffFor = (
  settings: ServerSettings | null | undefined,
  projectId: ProjectId | null,
): ReadonlyArray<string> =>
  settings == null ? [] : resolveProjectSettings(settings, projectId).settings.disabledSkills;

/** What a chat's menu offers: skills, and the commands some agents list for them, minus those off. */
export const withoutSkillsOff = <Item extends { readonly name: string }>(
  items: ReadonlyArray<Item>,
  off: ReadonlyArray<string>,
): ReadonlyArray<Item> =>
  off.length === 0 ? items : items.filter(({ name }) => !isSkillDisabled(off, name));

/**
 * Some agents only list a person's skills for the folder a chat works in. Reading this scans `cwd`
 * with each agent of the machine, as the "/" menu does there; true while some are still looking.
 */
export function createFolderSkillScanAtomFamily(input: {
  readonly providers: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<ReadonlyArray<ServerProvider> | null>;
  readonly scan: (target: {
    readonly environmentId: EnvironmentId;
    readonly instanceId: ProviderInstanceId;
    readonly cwd: string;
  }) => Atom.Atom<ProviderWorkspaceSnapshotRefreshState>;
}) {
  return Atom.family((target: { readonly environmentId: EnvironmentId; readonly cwd: string }) =>
    Atom.make((get) => {
      let scanning = false;
      for (const provider of get(input.providers(target.environmentId)) ?? []) {
        if (!provider.enabled || !provider.installed) continue;
        const state = get(input.scan({ ...target, instanceId: provider.instanceId }));
        if (isProviderWorkspaceSnapshotScanning(state)) scanning = true;
      }
      return scanning;
    }),
  );
}

/** Each skill of a machine once: several agents list the same one. */
export function skillsOnMachine(
  providers: ReadonlyArray<{
    readonly skills: ReadonlyArray<{
      readonly name: string;
      readonly enabled?: boolean | undefined;
      readonly description?: string | undefined;
      readonly shortDescription?: string | undefined;
    }>;
  }>,
  installed: JocaSkillsResult["installed"],
  disabled: ReadonlyArray<string>,
): ReadonlyArray<SkillOnMachine> {
  const found = new Map<string, SkillOnMachine>();
  for (const { name, description, changed, previous } of installed) {
    const on = !isSkillDisabled(disabled, name);
    found.set(name, { name, description, on, fromApp: true, changed, previous });
  }
  for (const { skills } of providers) {
    for (const { name, description, shortDescription, enabled } of skills) {
      const on = !isSkillDisabled(disabled, name);
      // One the agent's own settings turn off is in no menu, and this switch cannot turn it on.
      if (found.has(name) || (enabled === false && on)) continue;
      found.set(name, {
        name,
        description: description ?? shortDescription ?? "",
        on,
        fromApp: false,
        changed: false,
        previous: [],
      });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** From here on, finding one by eye takes too long. */
export const SKILLS_WITH_SEARCH = 12;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[-_:]+/g, " ")
    .toLowerCase();
const asWords = (name: string) => {
  const words = name.replace(/[-_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** `vercel:deploy-app` reads as "Deploy app", from "Vercel". */
export const skillTitle = (
  name: string,
): { readonly title: string; readonly plugin: string | null } => {
  const [title = "", ...plugin] = name.split(":").reverse();
  return { title: asWords(title), plugin: plugin.length === 0 ? null : asWords(plugin.join(" ")) };
};

/** Every word looked for is in the skill, in its technical name or in what is said about it. */
export const skillMatches = (search: string, ...texts: ReadonlyArray<string>): boolean => {
  const text = plain(texts.join(" "));
  return plain(search)
    .split(/\s+/)
    .every((word) => text.includes(word));
};

/** What to ask the server to put in plain words; `[]` when nothing has a description. */
export const skillsToExplain = (
  skills: ReadonlyArray<{ readonly name: string; readonly description: string }>,
): JocaSkillsExplainInput["skills"] =>
  skills
    .filter(({ description }) => description !== "")
    .slice(0, 300)
    .map(({ name, description }) => ({ name, description: description.slice(0, 4000) }));

type AssistantSkill = JocaAssistantSkillsResult["skills"][number];
interface MachineSkill {
  readonly name: string;
  readonly path: string;
}

/** Windows gives the same folder with either slash and either case. */
const skillFolder = (path: string) => {
  const folder = path.replaceAll("\\", "/").replace(/\/SKILL\.md$/i, "");
  return /^[a-z]:/i.test(folder) ? folder.toLowerCase() : folder;
};
const lastPart = (text: string, separator: string) => text.slice(text.lastIndexOf(separator) + 1);

/**
 * Whether the assistant's skill is a copy of the machine's. A plugin's is called `plugin:name` on
 * the machine and only `name` in the assistant, so names decide only when the origin is not known.
 */
const isCopyOf = (own: AssistantSkill, machine: MachineSkill) =>
  own.origin === undefined || own.origin === null
    ? own.name === machine.name ||
      lastPart(skillFolder(own.path), "/").toLowerCase() ===
        lastPart(machine.name, ":").toLowerCase()
    : skillFolder(own.origin) === skillFolder(machine.path);

/** The machine's skills this assistant does not have a copy of. */
export const skillsToGive = <Skill extends MachineSkill>(
  own: ReadonlyArray<AssistantSkill>,
  machine: ReadonlyArray<Skill>,
): ReadonlyArray<Skill> =>
  machine.filter((skill) => !own.some((assistantSkill) => isCopyOf(assistantSkill, skill)));

/** What taking a skill away loses for good; `null` when the machine still has the same one. */
export const skillLostWith = (
  own: AssistantSkill,
  machine: ReadonlyArray<MachineSkill>,
): "changed" | "only-copy" | null =>
  !machine.some((skill) => isCopyOf(own, skill)) ? "only-copy" : own.changed ? "changed" : null;

/** The names that stay off after one is switched. */
const disabledSkillsAfter = (
  disabled: ReadonlyArray<string>,
  name: string,
  on: boolean,
): ReadonlyArray<string> =>
  on ? disabled.filter((other) => other !== name) : [...new Set([...disabled, name])];

/**
 * Switches skills one at a time. Each change sends the whole list, so the next one starts from what
 * the one before left, also while the machine's own answer is still on its way.
 */
export function createSkillSwitch<Result extends { readonly _tag: string }>(host: {
  readonly current: () => ReadonlyArray<string>;
  readonly save: (disabled: ReadonlyArray<string>) => Promise<Result>;
}): (name: string, on: boolean) => Promise<Result> {
  let last: { readonly seen: unknown; readonly disabled: ReadonlyArray<string> } | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  return (name, on) => {
    const turn = queue.then(async () => {
      const now = host.current();
      const disabled = disabledSkillsAfter(last?.seen === now ? last.disabled : now, name, on);
      const result = await host.save(disabled);
      if (result._tag === "Success") last = { seen: host.current(), disabled };
      return result;
    });
    queue = turn.catch(() => undefined);
    return turn;
  };
}

/** A pasted text is a link when it starts like one; anything else is a folder. */
export const skillSourceFrom = (text: string): JocaSkillSource => {
  const trimmed = text.trim();
  if (/^https?:\/\//i.test(trimmed)) return { type: "link", url: trimmed };
  if (/^(www\.|github\.com\/)/i.test(trimmed)) return { type: "link", url: `https://${trimmed}` };
  return { type: "folder", path: trimmed };
};

const WARNINGS: Record<JocaMemoryThreat, string> = {
  "hidden-instruction": msg("It has text that tries to give the agent hidden orders."),
  secret: msg("It has something that looks like a password or key written in it."),
  exfiltration: msg("It has text that sends your data elsewhere."),
  "invisible-characters": msg("It has characters you can't see."),
};

export interface SkillAccessLine {
  readonly text: string | Msg;
  readonly danger: boolean;
  /** Names from the skill, shown as they are. */
  readonly names: ReadonlyArray<string>;
}

const moreCommands = (count: number) =>
  count === 1 ? msg("And 1 more command.") : msg`And ${{ count }} more commands.`;

/** What a skill can reach, worst first, said from its files. */
export function skillAccessLines(access: JocaSkillAccess): ReadonlyArray<SkillAccessLine> {
  const lines: Array<SkillAccessLine> = access.warnings.map((warning) => ({
    text: WARNINGS[warning],
    danger: true,
    names: [],
  }));
  const add = (text: string | Msg, names: ReadonlyArray<string> = [], danger = false) =>
    lines.push({ text, names, danger });
  if (access.notAllSeen) {
    add(msg("It is too long: I did not look at all of it."), [], true);
  }
  if (access.runsOnOpen) {
    add(msg("Runs commands on your machine as soon as an agent opens it."), [], true);
  }
  if (access.scripts.length > 0) {
    add(
      msg(
        "Brings programs, or files the app doesn't know, that the agent may run on your machine:",
      ),
      access.scripts,
    );
  }
  const commands = access.commands ?? [];
  if (commands.length > 0) {
    add(msg("Has commands or code the agent may run on your machine:"), commands);
  }
  if (access.moreCommands) add(moreCommands(access.moreCommands));
  if (access.downloads) {
    add(msg("Tells the agent to download something and run it."), [], true);
  }
  if (access.tools.length > 0) add(msg("Asks to use these without asking you:"), access.tools);
  if (access.secrets) add(msg("Mentions passwords, tokens or keys."));
  if (access.outsideProject) add(msg("Mentions files outside your project."));
  if (access.sites.length > 0) add(msg("Mentions these sites:"), access.sites);
  if (lines.length === 0) {
    add(msg("I found no programs or commands."));
  }
  return lines;
}

/** What pressing Install does, given what is already there; `null` when it can't be installed. */
export function skillInstallKind(preview: JocaSkillPreview): "install" | "update" | null {
  if (preview.existing === "person") return null;
  return preview.existing === "app" ? "update" : "install";
}
