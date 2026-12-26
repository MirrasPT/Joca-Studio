// Joca Studio — which folders of the machine may be shown to the assistants.
// Nothing is shared until the person picks a folder, and some are never accepted.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Where a folder really leads, asked when it is picked.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure path arithmetic.
import * as NodePath from "node:path";
import { JocaVirtualError, type JocaVirtualShare } from "@t3tools/contracts";

import { caminhoReal, dentroDe } from "../permissoes/caminhos.ts";

export interface ShareRules {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  /** The app's own folders: its database and its secrets. */
  readonly appFolders: ReadonlyArray<string>;
}

/** Where passwords, keys and other programs' settings live, under the person's home. */
const PRIVATE_IN_HOME = [
  ".ssh",
  ".aws",
  ".azure",
  ".gnupg",
  ".kube",
  ".docker",
  ".config",
  ".local",
  ".mozilla",
  ".password-store",
  ".claude",
  ".codex",
  ".gemini",
  "AppData",
  "Library",
];

const systemFolders = (platform: NodeJS.Platform) =>
  platform === "win32"
    ? ["Windows", "Program Files", "Program Files (x86)", "ProgramData"].map(
        (name) => `${process.env.SystemDrive ?? "C:"}\\${name}`,
      )
    : ["/etc", "/var/lib", "/root/.ssh", "/proc", "/sys", "/dev", "/boot", "/run", "/System"];

/**
 * The real folder behind `path`, or null when sharing it would show one of the forbidden ones:
 * itself, something inside it, or (a whole disk, the home folder) something that holds it.
 */
export const shareable = (path: string, rules: ShareRules): string | null => {
  const api = rules.platform === "win32" ? NodePath.win32 : NodePath.posix;
  // Only folders of a local disk: a network address has rules of its own.
  const local = (folder: string) =>
    rules.platform === "win32" ? /^[a-z]:[\\/]/i.test(folder) : api.isAbsolute(folder);
  if (!local(path)) return null;
  let real: string;
  try {
    // Follows junctions, short names and substituted drives; keeps the root as `C:\`.
    real = NodeFS.realpathSync.native(path);
    if (!NodeFS.statSync(real).isDirectory()) return null;
  } catch {
    return null;
  }
  if (!local(real) || api.parse(real).root === real) return null;
  const forbidden = [
    ...rules.appFolders,
    ...PRIVATE_IN_HOME.map((name) => api.join(rules.home, name)),
    ...systemFolders(rules.platform),
  ].map((folder) => caminhoReal(folder));
  const exposes = forbidden.some(
    (folder) => dentroDe(real, folder, true) || dentroDe(folder, real, true),
  );
  return exposes ? null : real;
};

/** The shares to keep, each under a name of its own; fails on the first folder that is refused. */
export const nameShares = (
  wanted: ReadonlyArray<{ readonly path: string; readonly writable: boolean }>,
  rules: ShareRules,
): Array<JocaVirtualShare> => {
  const api = rules.platform === "win32" ? NodePath.win32 : NodePath.posix;
  const taken = new Set<string>();
  return wanted.map(({ path, writable }) => {
    const real = shareable(path, rules);
    if (!real) throw new JocaVirtualError({ reason: "shareRefused", detail: path });
    const base = api.basename(real).slice(0, 90) || "Shared";
    let name = base;
    for (let next = 2; taken.has(name.toLowerCase()); next++) name = `${base} ${next}`;
    taken.add(name.toLowerCase());
    return { path: real, name, writable };
  });
};
