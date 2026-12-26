// JOCA: VOZ-LIVE — the hands-free voice conversation. A message said in it starts with this mark,
// shown in the chat; the server sees it and gives the turn the short, spoken-reply instructions.
import * as Schema from "effect/Schema";

export const JOCA_VOZ_PREFIXO = "🎙️ ";

export const eMensagemDeVoz = (text: string): boolean =>
  text.startsWith(JOCA_VOZ_PREFIXO.trimEnd());

/** How much of the end of a sentence the turn detector reads: 8 s of 16 kHz PCM16. */
export const JOCA_TURN_MAX_BYTES = 8 * 16_000 * 2;

export const JocaTurnEstimate = Schema.Struct({
  /** How likely the person has finished; absent while the detector is not installed. */
  probability: Schema.optionalKey(Schema.Number),
});
