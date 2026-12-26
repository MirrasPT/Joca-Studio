// JOCA: VOZ-LIVE — decides from the microphone level when the person starts and stops talking.
// The level is the capture's smoothed `min(1, RMS * 4)`, about 20 values a second: the web's
// worklet publishes it, the phone computes it with `criarMedidorDeNivel`. The thresholds follow
// the room's noise floor, so a fan or a quiet room both work.

export interface OpcoesDaDeteccao {
  /** Lowest level that counts as speech. */
  readonly limiarFala: number;
  /** Below this, after speech, the person is quiet. */
  readonly limiarSilencio: number;
  /** Speech must last this long to count (ignores clicks and coughs). */
  readonly inicioMs: number;
  /** Quiet this long after speech closes the sentence. */
  readonly silencioMs: number;
  /** Quiet this long reports a pause, once, so the sentence can be judged before it closes. */
  readonly pausaMs?: number;
}

export const DETECCAO_PADRAO: OpcoesDaDeteccao = {
  limiarFala: 0.12,
  limiarSilencio: 0.06,
  inicioMs: 220,
  silencioMs: 1_600,
  pausaMs: 200,
};

/**
 * With the turn detector, asked at the first short pause: a sentence it calls finished closes at
 * `FECHO_DE_FRASE_ACABADA_MS`; the others wait for `silencioMs`.
 */
export const DETECCAO_COM_TURNO: OpcoesDaDeteccao = {
  ...DETECCAO_PADRAO,
  silencioMs: 2_500,
};

// Measured on recorded speech (telephone European and Brazilian Portuguese): these cut no more
// sentences than a fixed 1.6 s wait and close finished ones about 0.2 s sooner.
export const TURNO_ACABADO_ACIMA_DE = 0.9;
export const FECHO_DE_FRASE_ACABADA_MS = 1_400;

/**
 * While a reply plays: the voice pauses as soon as something is heard, and only speech that goes
 * on, or has words, stops it for good.
 */
export const DETECCAO_A_INTERROMPER: OpcoesDaDeteccao = {
  limiarFala: 0.25,
  limiarSilencio: 0.06,
  inicioMs: 100,
  silencioMs: 1_600,
  pausaMs: 300,
};

/** After the reply came back from the speakers twice, only a louder sound pauses it. */
export const DETECCAO_A_INTERROMPER_COM_ECO: OpcoesDaDeteccao = {
  ...DETECCAO_A_INTERROMPER,
  limiarFala: 0.5,
};

/** Sound this long over a paused reply is the person, whatever the words turn out to be. */
export const FALA_SEGUIDA_MS = 1_500;

/** A sentence closes by itself after this long, so steady noise never holds it open. */
const FRASE_MAXIMA_MS = 30_000;
/** Below this share of the sentence's loudest moment counts as quiet, whatever the room noise did meanwhile. */
const SILENCIO_DO_PICO = 0.25;

export type EventoDeFala = "inicio" | "pausa" | "fim" | null;

export interface DeteccaoDeFala {
  readonly aFalar: () => boolean;
  /** When the current quiet stretch began, or null while the person is heard. */
  readonly silencioDesde: () => number | null;
  /** Feed the latest level at a steady tick; returns when speech starts, pauses or ends. */
  readonly medir: (nivel: number, agora: number, opcoes: OpcoesDaDeteccao) => EventoDeFala;
  /** The level the room alone explains. */
  readonly limiarDaSala: (opcoes: OpcoesDaDeteccao) => number;
  /** The level that counts as speech right now, for the meter. */
  readonly limiarDeFala: (opcoes: OpcoesDaDeteccao) => number;
  readonly repor: () => void;
}

/**
 * Watches the sound after a sentence was written out at its pause, and answers whether it rose
 * again. The tail of what was said only falls; a voice that goes on rises, however quiet.
 */
export function criarVigiaDaPausa(limiarDaSala: number): (nivel: number) => boolean {
  let minimo = Number.POSITIVE_INFINITY;
  let subiu = false;
  return (nivel) => {
    minimo = Math.min(minimo, nivel);
    subiu ||= nivel > Math.max(limiarDaSala, minimo * 1.5);
    return subiu;
  };
}

const RUIDO_INICIAL = 0.02;

export function criarDeteccaoDeFala(): DeteccaoDeFala {
  let aFalar = false;
  let acimaDesde: number | null = null;
  let abaixoDesde: number | null = null;
  let ruido = RUIDO_INICIAL;
  let inicioDaFrase = 0;
  let pico = 0;
  let pausaDita = false;
  const limiarDeFala = (o: OpcoesDaDeteccao) => Math.max(o.limiarFala, ruido * 2.5);

  return {
    aFalar: () => aFalar,
    silencioDesde: () => abaixoDesde,
    limiarDaSala: (o) => Math.max(o.limiarSilencio, ruido * 1.5),
    limiarDeFala,
    medir: (nivel, agora, o) => {
      const limiarFala = limiarDeFala(o);
      const limiarSilencio = Math.max(o.limiarSilencio, ruido * 1.5, pico * SILENCIO_DO_PICO);
      if (!aFalar) {
        // The noise floor follows the quiet moments only, slowly up and quickly down.
        if (nivel < limiarFala) ruido += (nivel - ruido) * (nivel < ruido ? 0.2 : 0.02);
        if (nivel >= limiarFala) {
          acimaDesde ??= agora;
          if (agora - acimaDesde >= o.inicioMs) {
            aFalar = true;
            abaixoDesde = null;
            pausaDita = false;
            inicioDaFrase = agora;
            pico = nivel;
            return "inicio";
          }
        } else acimaDesde = null;
        return null;
      }
      pico = Math.max(pico, nivel);
      const longaDemais = agora - inicioDaFrase >= FRASE_MAXIMA_MS;
      if (longaDemais || nivel < limiarSilencio) {
        abaixoDesde ??= agora;
        if (longaDemais || agora - abaixoDesde >= o.silencioMs) {
          pico = 0;
          aFalar = false;
          acimaDesde = null;
          abaixoDesde = null;
          return "fim";
        }
        if (o.pausaMs !== undefined && !pausaDita && agora - abaixoDesde >= o.pausaMs) {
          pausaDita = true;
          return "pausa";
        }
      } else {
        abaixoDesde = null;
        pausaDita = false;
      }
      return null;
    },
    repor: () => {
      aFalar = false;
      acimaDesde = null;
      abaixoDesde = null;
      pico = 0;
      pausaDita = false;
    },
  };
}

/**
 * The level of sound as it arrives in pieces, for a capture with no worklet: the same value and
 * pace as the web's, so the thresholds above mean the same on a phone.
 */
export function criarMedidorDeNivel(amostrasPorSegundo: number) {
  const intervalo = amostrasPorSegundo / 20;
  let amostras = 0;
  let energia = 0;
  let nivel = 0;
  return (pcm: Float32Array): number => {
    for (const amostra of pcm) {
      energia += amostra * amostra;
      amostras += 1;
      if (amostras < intervalo) continue;
      const alvo = Math.min(1, Math.sqrt(energia / amostras) * 4);
      const constante = alvo > nivel ? 0.075 : 0.2;
      nivel = alvo + (nivel - alvo) * Math.exp(-amostras / amostrasPorSegundo / constante);
      amostras = 0;
      energia = 0;
    }
    return nivel;
  };
}
