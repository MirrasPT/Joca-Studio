// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- O «Parar» mata o serviço na própria tecla, sem esperar por fibra nenhuma.
import * as NodeChildProcess from "node:child_process";

/** Quanto se espera que o serviço saia a bem antes de o matar pelo PID que ele próprio dá. */
const PRAZO_DE_PARAGEM_MS = 300;

export interface Processos {
  readonly platform: NodeJS.Platform;
  /** O que o comando escreveu; vazio quando não correu. */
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
        (_error, stdout) => resolve(stdout),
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

/** O número que o serviço dá pode já ser de outro programa. */
const eOCuaDriver = async (pid: number, { platform, executar }: Processos) =>
  platform === "win32"
    ? /^"cua-driver(?:\.exe)?"/im.test(
        await executar("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"]),
      )
    : /(?:^|\/)cua-driver\s*$/m.test(await executar("ps", ["-p", String(pid), "-o", "comm="]));

/** Mata o serviço que não saiu a bem; em Mac e Linux insiste se ele ignorar o pedido. */
export const forcarDriver = async (
  driver: string,
  extra: ReadonlyArray<string>,
  sistema: Processos,
): Promise<void> => {
  const estado = await sistema.executar(driver, ["status", ...extra]);
  const pid = Number(/^\s*pid:\s*(\d+)/m.exec(estado)?.[1]);
  if (!Number.isInteger(pid) || pid <= 0 || !(await eOCuaDriver(pid, sistema))) return;
  sistema.matar(pid, "SIGTERM");
  if (sistema.platform === "win32") return;
  await sistema.esperar(PRAZO_DE_PARAGEM_MS);
  if (await eOCuaDriver(pid, sistema)) sistema.matar(pid, "SIGKILL");
};

/** Pede ao Cua Driver que saia e, se não sair, mata-o. Devolve logo: não espera por nada. */
export const matarDriver = (
  platform: NodeJS.Platform,
  driver: string,
  extra: ReadonlyArray<string> = [],
): void => {
  const sair = NodeChildProcess.spawn(driver, ["stop", ...extra], {
    stdio: "ignore",
    windowsHide: true,
  });
  // Sem Cua Driver instalado não há nada a mexer no computador.
  sair.on("error", () => undefined);
  const forcar = setTimeout(
    () => void forcarDriver(driver, extra, desteComputador(platform)),
    PRAZO_DE_PARAGEM_MS,
  );
  sair.on("exit", (code) => {
    if (code === 0) clearTimeout(forcar);
  });
};
