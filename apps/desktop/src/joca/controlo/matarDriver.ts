// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- O «Parar» mata o serviço na própria tecla, sem esperar por fibra nenhuma.
import * as NodeChildProcess from "node:child_process";

/** Quanto se espera que o serviço saia a bem antes de o matar pelo PID que ele próprio dá. */
const PRAZO_DE_PARAGEM_MS = 300;

export interface Processos {
  readonly platform: NodeJS.Platform;
  /** O que o comando escreveu, nas duas saídas; vazio quando não correu. */
  readonly executar: (comando: string, args: ReadonlyArray<string>) => Promise<string>;
  readonly matar: (pid: number, sinal: "SIGTERM" | "SIGKILL") => void;
  readonly esperar: (ms: number) => Promise<void>;
}

const desteComputador = (platform: NodeJS.Platform): Processos => ({
  platform,
  executar: (comando, args) =>
    new Promise((resolve) => {
      NodeChildProcess.execFile(
        comando,
        [...args],
        { windowsHide: true, timeout: 2000 },
        (_error, stdout, stderr) => resolve(stdout + stderr),
      );
    }),
  matar: (pid, sinal) => {
    try {
      process.kill(pid, sinal);
    } catch {
      // Já saiu.
    }
  },
  esperar: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

/** O número que o serviço dá pode já ser de outro programa. `undefined`: não se conseguiu ver. */
const eOCuaDriver = async (pid: number, { platform, executar }: Processos) => {
  if (platform !== "win32") {
    return /(?:^|\/)cua-driver\s*$/m.test(await executar("ps", ["-p", String(pid), "-o", "comm="]));
  }
  // Sem nenhum processo com esse número, o `tasklist` também escreve; vazio é porque não correu.
  const lista = await executar("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]);
  return lista === "" ? undefined : /^"cua-driver(?:\.exe)?"/im.test(lista);
};

/**
 * Mata o serviço que não saiu a bem; em Mac e Linux insiste se ele ignorar o pedido. Responde se
 * ele deixou mesmo de correr: o que não se conseguiu ver conta como não.
 */
export const forcarDriver = async (
  driver: string,
  extra: ReadonlyArray<string>,
  sistema: Processos,
): Promise<boolean> => {
  const estado = await sistema.executar(driver, ["status", ...extra]);
  if (/daemon is not running/i.test(estado)) return true;
  const pid = Number(/^\s*pid:\s*(\d+)/m.exec(estado)?.[1]);
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const corre = await eOCuaDriver(pid, sistema);
  if (corre !== true) return corre === false;
  sistema.matar(pid, "SIGTERM");
  await sistema.esperar(PRAZO_DE_PARAGEM_MS);
  if ((await eOCuaDriver(pid, sistema)) === false) return true;
  if (sistema.platform === "win32") return false;
  sistema.matar(pid, "SIGKILL");
  await sistema.esperar(PRAZO_DE_PARAGEM_MS);
  return (await eOCuaDriver(pid, sistema)) === false;
};

/**
 * Pede ao Cua Driver que saia e, se não sair, mata-o. O pedido segue logo; a resposta, que diz se
 * ele saiu, vem depois.
 */
export const matarDriver = (
  platform: NodeJS.Platform,
  driver: string,
  extra: ReadonlyArray<string> = [],
): Promise<boolean> =>
  new Promise((resolve) => {
    const sair = NodeChildProcess.spawn(driver, ["stop", ...extra], {
      stdio: "ignore",
      windowsHide: true,
    });
    const forcar = setTimeout(
      () => void forcarDriver(driver, extra, desteComputador(platform)).then(resolve),
      PRAZO_DE_PARAGEM_MS,
    );
    sair.on("error", (cause: NodeJS.ErrnoException) => {
      // Sem Cua Driver instalado não há nada a mexer no computador.
      if (cause.code !== "ENOENT") return;
      clearTimeout(forcar);
      resolve(true);
    });
    sair.on("exit", (code) => {
      if (code !== 0) return;
      clearTimeout(forcar);
      resolve(true);
    });
  });
