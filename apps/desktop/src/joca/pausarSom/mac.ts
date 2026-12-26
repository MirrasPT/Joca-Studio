// Joca Studio — VOZ-PAUSA: macOS. Um `osascript` por app, em paralelo e cada um com o seu prazo,
// para um aviso de Automação por responder não atrasar os outros. Só retoma o que pausou: leitores
// com `ok:1`; browsers com `ok:n>0` ou `timeout` (a retoma só toca em elementos marcados).
import { type AppMac, JXA_PAUSAR, JXA_RETOMAR, lerResultadoMac } from "./scripts.ts";
import type { Pausa, VoicePauseAppState } from "./tipos.ts";

/** Rejeita com `{ killed: true }` quando o prazo acaba (como o `execFile` com `timeout`). */
export type ExecutarOsascript = (script: string, timeoutMs: number) => Promise<string>;

export const PRAZO_LEITOR_MAC_MS = 3_000;
export const PRAZO_BROWSER_MAC_MS = 5_000;

const APPS: ReadonlyArray<{ readonly app: AppMac; readonly browser: boolean }> = [
  { app: "spotify", browser: false },
  { app: "music", browser: false },
  { app: "chrome", browser: true },
  { app: "safari", browser: true },
];

const correr = (
  executar: ExecutarOsascript,
  script: string,
  browser: boolean,
): Promise<{ state: VoicePauseAppState; n: number }> => {
  let saida: Promise<string>;
  try {
    saida = executar(script, browser ? PRAZO_BROWSER_MAC_MS : PRAZO_LEITOR_MAC_MS);
  } catch (erro) {
    saida = Promise.reject(erro);
  }
  return saida.then(lerResultadoMac, (erro: unknown) => ({
    state:
      typeof erro === "object" && erro !== null && (erro as { killed?: unknown }).killed === true
        ? "timeout"
        : "failed",
    n: 0,
  }));
};

export async function pausarNoMac(executar: ExecutarOsascript): Promise<Pausa> {
  const resultados = await Promise.all(
    APPS.map(({ app, browser }) => correr(executar, JXA_PAUSAR[app], browser)),
  );
  const aRetomar = APPS.filter(({ browser }, i) => {
    const { state, n } = resultados[i]!;
    return browser ? (state === "ok" && n > 0) || state === "timeout" : state === "ok" && n === 1;
  });
  return {
    apps: APPS.map(({ app }, i) => ({ app, state: resultados[i]!.state })),
    retomar: async () => {
      const retomas = await Promise.all(
        aRetomar.map(({ app, browser }) =>
          correr(executar, JXA_RETOMAR[app], browser).then(({ state }) => ({ app, state })),
        ),
      );
      const falhas = retomas.filter(({ state }) => state !== "ok" && state !== "not-running");
      if (falhas.length > 0)
        throw new Error(falhas.map(({ app, state }) => `${app}=${state}`).join(", "));
    },
  };
}
