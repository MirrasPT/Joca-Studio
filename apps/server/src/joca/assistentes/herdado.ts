/**
 * The assistant that came from the app of before keeps the role it had, in its instructions. A
 * file in its desk says so: it goes with the assistant to another machine and into the backups.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- One look at the disk per desk, when the assistants change.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Pure path arithmetic.
import * as NodePath from "node:path";

export const PERFIL_HERDADO = ".perfil-herdado.json";
export const TEXTO_DO_PERFIL_HERDADO = '{"versao":1}\n';

/** Also leaves the file where an older version brought the assistant without one. */
export const temPerfilHerdado = (pasta: string, origem: string | null): boolean => {
  const ficheiro = NodePath.join(pasta, PERFIL_HERDADO);
  if (NodeFS.existsSync(ficheiro)) return true;
  if (origem !== "legacy") return false;
  try {
    NodeFS.writeFileSync(ficheiro, TEXTO_DO_PERFIL_HERDADO, { flag: "wx", mode: 0o600 });
  } catch {
    // Its folder is not there now. The table still says it, and next time the file is tried again.
  }
  return true;
};
