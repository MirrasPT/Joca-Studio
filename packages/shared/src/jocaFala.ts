/** What a voice conversation reads in a transcript and in a reply, for web and mobile. */

// Hesitations and "I'm listening" sounds: not a sentence, and no reason to stop a reply.
// Stretched vowels count, but a single "é" or "e" is a word.
const HESITATION =
  /^(h+u*m+|hu+m+|mm+|m+h+m*|u+h+|uhu+m*|a+h+|e+h+|e+h+m+|a+h+m+|o+h+|ã+h*|â+h*|ê+h*|é{2,}h*|á{2,}h*|ó{2,}h*|e{3,}|a{3,}|hã+|ahã|aham|uhum)$/u;

// Digits count: a recognizer writes "cinco" as "5".
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of what was said, without the hesitations. */
export const palavrasDitas = (text: string): string[] =>
  words(text).filter((word) => !HESITATION.test(word));

/** Whether something was actually said: a cough or "hum-hum" transcribes to nothing of the kind. */
export function temPalavras(text: string): boolean {
  const said = words(text);
  // "um um" is how a recognizer writes "hum-hum"; a single "um" is the number.
  if (said.length > 1 && said.every((word) => word === "um" || HESITATION.test(word))) return false;
  return said.some((word) => !HESITATION.test(word));
}

// Said over a reply to stop it, even when the reply uses the same word.
const STOP_WORDS = new Set(["pára", "para", "espera", "não", "stop", "chega"]);

/** Whether what the microphone heard is the reply itself, coming back from the speakers. */
export function eEcoDaResposta(heard: string, reply: string): boolean {
  const said = words(heard);
  // `every` is also true when nothing was said.
  if (said.every((word) => STOP_WORDS.has(word))) return false;
  const spoken = new Set(words(reply));
  return said.filter((word) => spoken.has(word)).length / said.length >= 0.6;
}

/** A sound shorter than this, with no transcript to check, is noise: a cough, a knock. */
const SHORT_NOISE_MS = 600;

/**
 * What a short sound heard over a reply was. `heard` is its transcript, or null when nothing can
 * transcribe it, which leaves its length as the only clue.
 */
export function oQueInterrompeu(
  heard: string | null,
  soundMs: number,
  reply: string,
): "words" | "echo" | "noise" {
  if (heard === null) return soundMs >= SHORT_NOISE_MS ? "words" : "noise";
  if (!temPalavras(heard)) return "noise";
  return eEcoDaResposta(heard, reply) ? "echo" : "words";
}

/** The last `capacity` samples of a recording, as the 16-bit PCM the speech endpoints take. */
export function criarFitaDeAudio(capacity: number) {
  const tape = new Int16Array(capacity);
  let written = 0;
  return {
    juntar(pcm: Float32Array) {
      for (let i = Math.max(0, pcm.length - capacity); i < pcm.length; i++)
        tape[(written + i) % capacity] = Math.max(-1, Math.min(1, pcm[i]!)) * 32_767;
      written += pcm.length;
    },
    limpar() {
      written = 0;
    },
    ultimas(samples: number): Uint8Array {
      const size = Math.min(samples, written, capacity);
      const out = new Int16Array(size);
      for (let i = 0; i < size; i++) out[i] = tape[(written - size + i) % capacity]!;
      return new Uint8Array(out.buffer);
    },
  };
}

// What starts a line that is shown and not said: a list item, a table row or indented code.
const LINHA_DE_BLOCO = /^\s*(?:(?:[-*+]|\d{1,3}[.)])\s|\|)|^(?: {4}|\t)\s*\S/u;
const ITEM_DE_LISTA = /^\s*(?:[-*+]|\d{1,3}[.)])\s/u;
const SO_IMAGENS = /^\s*(?:!\[[^\]]*\]\([^)]*\)\s*)+$/u;
// A last line still arriving that may yet turn out to be one of those, or a code fence.
const PODE_SER = /^\s*(?:[-*+]|\d{1,3}[.)]?|`{1,2}|~{1,2}|!.*)?$/u;

/**
 * The reply as it is said aloud: lists, tables, code and images are not read, and `noChat` says once
 * that they are in the chat. What it returns for the start of a reply is the start of what it
 * returns for the whole of it, so the reading goes on by position while the reply arrives.
 */
export function respostaFalada(resposta: string, completa: boolean, noChat: string): string {
  let falada = "";
  let cerca: string | null = null;
  let avisado = false;
  let emLista = false;
  const mostrar = () => {
    if (!avisado) falada += `${noChat}\n`;
    avisado = true;
  };
  for (const linha of resposta.split(/(?<=\n)/u)) {
    if (cerca !== null) {
      if (linha.trimStart().startsWith(cerca)) cerca = null;
      continue;
    }
    if (!linha.endsWith("\n") && !completa && PODE_SER.test(linha)) break;
    const abre = linha.match(/^\s*(```|~~~)(.*)/u);
    if (abre) {
      // ```one line``` closes itself.
      if (!abre[2]!.includes(abre[1]!)) cerca = abre[1]!;
      mostrar();
    } else if (
      LINHA_DE_BLOCO.test(linha) ||
      SO_IMAGENS.test(linha) ||
      (emLista && /^\s{2,}\S/u.test(linha))
    ) {
      emLista ||= ITEM_DE_LISTA.test(linha);
      mostrar();
    } else {
      if (linha.trim() !== "") emLista = false;
      falada += linha;
    }
  }
  return falada;
}

// Flags, braces, paths and the like: a command or its arguments, which are shown and not read.
const CODIGO = /[{}<>|`$\\=]|(?:^|\s)[-+]{1,2}[a-z]|\S\/\S+\//iu;

export const temCodigo = (texto: string): boolean => CODIGO.test(texto);

const SENTENCE_END = /[.!?…]["'»)\]”’*_]*(?=\s)|\n+/gu;

/**
 * The part of a reply ready to be read, from where the reading stopped: the first sentence alone,
 * so the voice starts at once, then every whole sentence that has arrived. `complete` means no
 * more text is coming.
 */
export function proximoTrecho(rest: string, first: boolean, complete: boolean): string {
  if (complete && !first) return rest;
  // A code block is read whole, not cut at the periods inside it.
  const fences = rest.split("```");
  const open = fences.length % 2 === 0;
  const readable = open && !complete ? fences.slice(0, -1).join("```") : rest;
  let end = 0;
  for (const match of readable.matchAll(SENTENCE_END)) {
    const next = match.index + match[0].length;
    if (!/\p{L}|\p{N}/u.test(readable.slice(0, next))) continue;
    end = next;
    if (first) break;
  }
  if (end > 0) return rest.slice(0, end);
  return complete ? rest : "";
}
