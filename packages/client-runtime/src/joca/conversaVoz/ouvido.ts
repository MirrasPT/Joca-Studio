// oxlint-disable effecttsgo/global-timers, effecttsgo/global-console -- runs in the app's UI, outside an Effect runtime.
// JOCA: VOZ-LIVE — what the voice conversation does with the sound itself, on any client: keeps
// the last half minute, writes out each sentence cut from it, and tells whether a paused
// sentence is over. Where the sound is written out is the client's to say.
import { TURNO_ACABADO_ACIMA_DE } from "@t3tools/shared/jocaDeteccaoDeFala";
import { criarFitaDeAudio } from "@t3tools/shared/jocaFala";
import * as Schema from "effect/Schema";

import { ConnectionTransientError } from "../../connection/model.ts";
import type { RemoteEnvironmentRequestError } from "../../rpc/http.ts";
import { isHttpOriginTransportFailure } from "../../state/environmentHttpAuth.ts";

export const AMOSTRAS_POR_SEGUNDO = 16_000;
/** A sentence closes by itself at 30 s; this keeps it whole. */
const SEGUNDOS_GUARDADOS = 35;
/** The turn detector reads at most the last 8 s. */
const SEGUNDOS_DO_DETETOR = 8;
/** A transcript later than this is no use: the reply waits on it, paused. */
const TRANSCREVER_NO_MAXIMO_MS = 4_000;
/** A sentence is tried again when the machine is busy or the connection drops. */
const REPETIR_APOS_MS = [500, 1_500, 4_000];
const eLigacaoPassageira = Schema.is(ConnectionTransientError);

/** The computer that writes it out cannot be reached right now. */
export class SemComputador extends Schema.TaggedError<SemComputador>()("SemComputador", {}) {
  override get message() {
    return "The voice machine is not connected.";
  }
}

/**
 * Only a dropped network or a busy machine passes by itself: a refusal, a missing key or account,
 * or a model that is not there fails the same way every time.
 */
function falhaPassageira(erro: unknown): boolean {
  if (typeof erro !== "object" || erro === null || !("_tag" in erro)) return false;
  const falha = erro as RemoteEnvironmentRequestError | SemComputador;
  switch (falha._tag) {
    case "SemComputador":
    case "EnvironmentInternalError":
      return true;
    case "EnvironmentRequestInvalidError":
      return falha.reason === "speech_busy";
    case "RemoteEnvironmentAuthUndeclaredStatusError":
      return falha.status >= 500 || falha.status === 408 || falha.status === 429;
    default:
      return (
        isHttpOriginTransportFailure(falha) ||
        // Renewing a DPoP key over a dropped network wraps the connection's own error instead.
        (falha._tag === "RemoteEnvironmentAuthFetchError" && eLigacaoPassageira(falha.cause))
      );
  }
}

export interface PortasDoOuvido {
  /** One try at writing out 16 kHz mono PCM. */
  readonly transcrever: (s16le: Uint8Array, signal?: AbortSignal) => Promise<string>;
  /** A paid service is asked once per sentence, never about a sound that may not be all of it. */
  readonly pago: () => boolean;
  /** False when a failed try may already have been charged. */
  readonly repetivel: () => boolean;
  /** How sure it is that the sentence in the sound is over, or null where nothing can tell. */
  readonly detetar: (s16le: Uint8Array) => Promise<number | null> | null;
}

export function criarOuvido(portas: PortasDoOuvido) {
  const fita = criarFitaDeAudio(SEGUNDOS_GUARDADOS * AMOSTRAS_POR_SEGUNDO);
  let turnoPronto = false;
  /** The speech model takes one recording at a time. */
  let fila: Promise<unknown> = Promise.resolve();
  let aEspreitar = false;

  const emFila = <T>(trabalho: () => Promise<T>): Promise<T> => {
    const feito = fila.then(trabalho, trabalho);
    fila = feito.catch(() => {});
    return feito;
  };
  const ultimos = (ms: number) => fita.ultimas(Math.ceil((ms / 1_000) * AMOSTRAS_POR_SEGUNDO));
  /** One try: a failed one is no answer. */
  const umaTentativa = (audio: Uint8Array, signal?: AbortSignal): Promise<string | null> =>
    emFila(() => portas.transcrever(audio, signal)).catch((erro: unknown) => {
      console.warn("[joca] could not transcribe what was heard", erro);
      return null;
    });

  return {
    /** The sound of the last `ms`, as it would be written out. */
    ultimos,
    /** Every chunk the microphone records. */
    juntar: (pcm: Float32Array) => fita.juntar(pcm),
    limpar: () => fita.limpar(),
    turnoPronto: () => turnoPronto,
    /** The turn detector is loaded on the machine that gets the audio. */
    marcarDetetor: (pronto: boolean) => {
      turnoPronto = pronto;
    },
    /**
     * The words of the sentence in the last `ms` of sound, which is cut at once. `jaEscrita` is the
     * same sentence asked for at its first pause, used when it answered.
     */
    transcrever: async (ms: number, jaEscrita?: Promise<string | null> | null): Promise<string> => {
      const audio = ultimos(ms);
      const escrita = await jaEscrita;
      if (escrita != null) return escrita;
      return emFila(async () => {
        for (let vez = 0; ; vez += 1) {
          try {
            return await portas.transcrever(audio);
          } catch (erro) {
            const espera = REPETIR_APOS_MS[vez];
            // A paid service is asked once: a lost answer may already have been charged.
            if (espera === undefined || !portas.repetivel() || !falhaPassageira(erro)) throw erro;
            await new Promise((resolve) => globalThis.setTimeout(resolve, espera));
          }
        }
      });
    },
    /**
     * Starts writing out the sentence so far, while it waits to close. Null when it is not asked:
     * a paid model, or the one before is still being written out.
     */
    espreitar: (ms: number): Promise<string | null> | null => {
      if (portas.pago() || aEspreitar) return null;
      aEspreitar = true;
      return umaTentativa(ultimos(ms)).finally(() => {
        aEspreitar = false;
      });
    },
    /** Whether the sentence so far sounds finished; false when nothing can tell. */
    acabouAFrase: async (): Promise<boolean> => {
      if (!turnoPronto) return false;
      try {
        const certeza = portas.detetar(fita.ultimas(SEGUNDOS_DO_DETETOR * AMOSTRAS_POR_SEGUNDO));
        return certeza !== null && ((await certeza) ?? 0) > TURNO_ACABADO_ACIMA_DE;
      } catch (erro) {
        // Without it every sentence would wait for the long ceiling: back to the fixed pause.
        turnoPronto = false;
        console.warn("[joca] the end-of-sentence detector stopped answering", erro);
        return false;
      }
    },
    /** The words in the last `ms` of sound heard over a reply, or null when nothing can tell. */
    oQueSeOuviu: (ms: number): Promise<string | null> => {
      // A paid cloud model is not asked about every cough.
      if (portas.pago()) return Promise.resolve(null);
      // Not `AbortSignal.timeout`, which the phone's engine does not have.
      const demora = new AbortController();
      const timer = globalThis.setTimeout(() => demora.abort(), TRANSCREVER_NO_MAXIMO_MS);
      return umaTentativa(ultimos(ms), demora.signal).finally(() => globalThis.clearTimeout(timer));
    },
  };
}

export type Ouvido = ReturnType<typeof criarOuvido>;
