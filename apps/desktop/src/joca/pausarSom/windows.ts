// oxlint-disable effecttsgo/node-builtin-import -- Só o tipo do processo filho; o PowerShell vive fora de qualquer fibra.
// Joca Studio — VOZ-PAUSA: Windows. Um PowerShell 5.1 fica vivo durante a gravação com os objetos
// das sessões que ele próprio pausou; a retoma é uma linha no stdin. Se o Electron morrer, o stdin
// fecha e o PowerShell retoma sozinho (EOF). Nunca se mata o processo: acaba sozinho.
import type * as NodeChildProcess from "node:child_process";

import type { Pausa, VoicePauseAppState } from "./tipos.ts";

export const PRAZO_PRONTO_WINDOWS_MS = 4_000;

/** O mínimo do processo filho que a pausa usa (os testes dão um falso). */
export interface ProcessoFalso {
  readonly stdout: { on(evento: "data", ouvinte: (dados: unknown) => void): unknown };
  readonly stdin: {
    write(texto: string): unknown;
    end(): unknown;
    on(evento: "error", ouvinte: (erro: Error) => void): unknown;
  };
  on(evento: "close" | "error", ouvinte: (...args: Array<unknown>) => void): unknown;
}

export type LancarPowershell = () =>
  | NodeChildProcess.ChildProcessWithoutNullStreams
  | ProcessoFalso;

/** Devolve o cancelar. */
export type Relogio = (ms: number, fn: () => void) => () => void;

export async function pausarNoWindows(lancar: LancarPowershell, relogio: Relogio): Promise<Pausa> {
  let processo: ProcessoFalso;
  try {
    processo = lancar();
  } catch {
    return { apps: [{ app: "windows", state: "failed" }], retomar: async () => {} };
  }
  // EPIPE quando o PowerShell já saiu (0 pausados): não há nada a retomar.
  processo.stdin.on("error", () => {});
  let fechado = false;
  const state = await new Promise<VoicePauseAppState>((resolve) => {
    let texto = "";
    const cancelar = relogio(PRAZO_PRONTO_WINDOWS_MS, () => resolve("timeout"));
    const acabar = (estado: VoicePauseAppState) => {
      cancelar();
      resolve(estado);
    };
    processo.stdout.on("data", (dados) => {
      texto += String(dados);
      if (/^pronto \d+\s*$/m.test(texto)) acabar("ok");
      else if (/^falhou\s*$/m.test(texto)) acabar("failed");
    });
    processo.on("close", () => {
      fechado = true;
      acabar("failed");
    });
    processo.on("error", () => {
      fechado = true;
      acabar("failed");
    });
  });
  let retomado = false;
  return {
    apps: [{ app: "windows", state }],
    retomar: async () => {
      if (retomado || fechado) return;
      retomado = true;
      processo.stdin.write("retomar\n");
      processo.stdin.end();
    },
  };
}
