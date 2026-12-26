// JOCA: COFRE-SRV — ligações de módulo entre o cofre (frente 1) e o navegador (frente 2), como o
// travão do REG (`travaoRegisto.ts`): o navegador regista as mãos; o motor do cofre regista a fonte
// de logins e o executor. Sem registo, quem usa recebe `undefined` e responde «indisponível».
import type { ThreadId } from "@t3tools/contracts";

import type { ExecutorDoCofre, FonteDeLogins, MaosDoCofre } from "./tipos.ts";

let maos: MaosDoCofre | undefined;
let fonte: FonteDeLogins | undefined;
let executor: ExecutorDoCofre | undefined;
let espera: EsperaDaCasa | undefined;

/** What a chat does when the vault's machine is off (`espera.ts`). */
export interface EsperaDaCasa {
  /** The chat waits, and this is what its agent reads. Null when the machine is not off. */
  readonly esperar: (threadId: ThreadId) => Promise<string | null>;
  /** The vault answered this chat, so it waits for nothing. */
  readonly acabar: (threadId: ThreadId) => Promise<void>;
}
export const definirEsperaDaCasa = (e: EsperaDaCasa | undefined): void => {
  espera = e;
};
export const esperaDaCasa = (): EsperaDaCasa | undefined => espera;

let acesso: ((nomes: ReadonlyArray<string>) => Promise<void>) | undefined;
export const definirAcessoRetirado = (f: typeof acesso): void => {
  acesso = f;
};
/** A link or a device was removed; `nomes`: what the devices are called. Never rejects. */
export const acessoRetirado = (nomes: ReadonlyArray<string>): Promise<void> =>
  acesso?.(nomes) ?? Promise.resolve();

export const definirMaosDoCofre = (m: MaosDoCofre | undefined): void => {
  maos = m;
};
export const maosDoCofre = (): MaosDoCofre | undefined => maos;

export const definirFonteDeLogins = (f: FonteDeLogins | undefined): void => {
  fonte = f;
};
export const fonteDeLogins = (): FonteDeLogins | undefined => fonte;

export const definirExecutorDoCofre = (f: ExecutorDoCofre | undefined): void => {
  executor = f;
};
export const executorDoCofre = (): ExecutorDoCofre | undefined => executor;
