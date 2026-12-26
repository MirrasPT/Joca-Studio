// Joca Studio — B3.6: a pasta de dados por omissão passou de `~/.joca-studio-t3` para `~/.joca-studio`.
// Na primeira vez que a pasta é pedida, a antiga muda de nome (rename atómico, nunca se apaga nada).
// Cópia igual em `apps/desktop/src/joca/dataDir.ts` (o servidor e o desktop não partilham código nosso).
// oxlint-disable-next-line effecttsgo/node-builtin-import -- corre síncrono, antes de existir runtime do Effect.
import * as NodeFS from "node:fs";

export const JOCA_HOME_DIR_NAME = ".joca-studio";
export const LEGACY_HOME_DIR_NAME = ".joca-studio-t3";

// Um servidor da pasta antiga ainda vivo (a app antiga aberta) segura a base de dados: não se muda a meio.
function legacyServerRunning(legacy: string, join: (...parts: string[]) => string): boolean {
  for (const stateDir of ["userdata", "dev"]) {
    try {
      const runtime = JSON.parse(
        NodeFS.readFileSync(join(legacy, stateDir, "server-runtime.json"), "utf8"),
      ) as { readonly pid?: unknown };
      if (typeof runtime.pid !== "number") continue;
      process.kill(runtime.pid, 0);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException | null)?.code === "EPERM") return true;
    }
  }
  return false;
}

// Qualquer falha a ler o disco conta como «não existe»: fica a pasta nova, como no T3.
function exists(target: string): boolean {
  try {
    return NodeFS.existsSync(target);
  } catch {
    return false;
  }
}

/** A pasta de dados por omissão; migra a antiga se a nova ainda não existir. */
export function resolveJocaHome(home: string, join: (...parts: string[]) => string): string {
  const current = join(home, JOCA_HOME_DIR_NAME);
  const legacy = join(home, LEGACY_HOME_DIR_NAME);
  if (exists(current) || !exists(legacy)) return current;
  // Com a app antiga aberta usa-se a pasta antiga nesta sessão; a migração fica para o arranque seguinte.
  if (legacyServerRunning(legacy, join)) return legacy;
  try {
    NodeFS.renameSync(legacy, current);
    return current;
  } catch {
    return legacy;
  }
}
