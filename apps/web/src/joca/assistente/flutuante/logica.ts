// Joca Studio — JOCA-OLHO: o que o olho, os satélites e as pílulas mostram (puros, testáveis sem o GT).
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import type { JocaWorker } from "@t3tools/contracts";
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";
import type { EstadoDoChat } from "../../navegacao/navegacao.logic";

// Uma janela sempre por cima nunca fica `document.hidden` e o `<joca-eye>` redesenha a cada frame nos
// estados contínuos (`olho/joca-eye.js`, `CONTINUOUS`): estes tetos param-no.
export const OLHO_PENSAR_MAX_MS = 120_000;
export const OLHO_OLHAR_MAX_MS = 10_000;
export const OLHO_FEITO_MS = 1_200;
const PRONTO_MS = 30 * 60_000;

export type EstadoDoOlho = "idle" | "look" | "listening" | "thinking" | "speaking" | "done";

export function estadoDoOlho(input: {
  readonly voz: VoiceInputState["phase"];
  readonly joca: EstadoDoChat | null;
  readonly jocaATrabalharDesde: number | null;
  readonly haTrabalhadoresACorrer: boolean;
  readonly trabalhadoresMudaramEm: number | null;
  readonly feitoEm: number | null;
  readonly falando: boolean;
  readonly agora: number;
}): EstadoDoOlho {
  if (input.voz === "recording" || input.voz === "transcribing") return "listening";
  if (input.voz === "preparing" || input.voz === "post-processing") return "thinking";
  if (input.falando) return "speaking";
  if (
    input.joca === "trabalhar" &&
    input.jocaATrabalharDesde !== null &&
    input.agora - input.jocaATrabalharDesde < OLHO_PENSAR_MAX_MS
  ) {
    return "thinking";
  }
  if (input.feitoEm !== null && input.agora - input.feitoEm < OLHO_FEITO_MS) return "done";
  if (
    input.haTrabalhadoresACorrer &&
    input.trabalhadoresMudaramEm !== null &&
    input.agora - input.trabalhadoresMudaramEm < OLHO_OLHAR_MAX_MS
  ) {
    return "look";
  }
  return "idle";
}

/** «Tenho algo para ti»: um aviso que precisa do dono, ou o chat do JOCA à espera dele. */
export function temBrilho(input: {
  readonly alertasAbertos: number;
  readonly joca: EstadoDoChat | null;
}): boolean {
  return input.alertasAbertos > 0 || input.joca === "espera";
}

export type EstadoDoSatelite = "corre" | "precisa" | "pronto";

/** Lei 3: um trabalhador em estado desconhecido não ganha ponto. */
export function estadoDoSatelite(w: JocaWorker, agora: number): EstadoDoSatelite | null {
  switch (w.state) {
    case "working":
      return "corre";
    case "waiting":
    case "failed":
    case "stalled":
      return "precisa";
    case "done": {
      const quando = w.lastSummaryAt === null ? Number.NaN : Date.parse(w.lastSummaryAt);
      return Number.isFinite(quando) && agora - quando < PRONTO_MS ? "pronto" : null;
    }
    case "unknown":
      return null;
  }
}

const ORDEM: Record<EstadoDoSatelite, number> = { precisa: 0, corre: 1, pronto: 2 };

function porEstado(
  workers: ReadonlyArray<JocaWorker>,
  agora: number,
  max: number,
): ReadonlyArray<{ readonly worker: JocaWorker; readonly estado: EstadoDoSatelite }> {
  return workers
    .flatMap((worker) => {
      const estado = estadoDoSatelite(worker, agora);
      return estado === null ? [] : [{ worker, estado }];
    })
    .toSorted((a, b) => ORDEM[a.estado] - ORDEM[b.estado])
    .slice(0, max);
}

export function satelites(workers: ReadonlyArray<JocaWorker>, agora: number) {
  return porEstado(workers, agora, 3);
}

export function pilulas(workers: ReadonlyArray<JocaWorker>, agora: number) {
  return porEstado(workers, agora, 6);
}

const RESUMO_MAX = 220;

/** A última resposta do JOCA em 1 ou 2 frases de texto corrido; o resto lê-se na janela principal. */
export function resumirResposta(texto: string): string {
  const limpo = texto
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/\*\*|__|[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const frases = limpo.match(/[^.!?…]+(?:[.!?…]+|$)/g)?.map((frase) => frase.trim()) ?? [];
  const duas = frases.slice(0, 2).join(" ");
  const cortou = frases.length > 2;
  if (duas.length <= RESUMO_MAX) return cortou ? `${duas.replace(/[.!?…]*$/, "")}…` : duas;
  return `${duas.slice(0, RESUMO_MAX - 1).trimEnd()}…`;
}

export function primeiraFrase(texto: string, max = 90): string {
  const limpo = texto.replace(/\s+/g, " ").trim();
  const frase = /^[^.!?…]+[.!?…]*/.exec(limpo)?.[0].trim() ?? limpo;
  return frase.length <= max ? frase : `${frase.slice(0, max - 1).trimEnd()}…`;
}

export function rotuloDaTecla(
  atalho: { readonly accelerator: string; readonly platform: string },
  resolve: MessageResolver = mSource,
): string {
  const espaco = resolve(msg({ context: "keyboard key" })`Space`);
  return atalho.platform === "darwin" ? `⌥ ${espaco}` : `Ctrl+Alt+${espaco}`;
}

/** Perder o foco recolhe, mas nunca com texto por enviar nem a meio de um ditado. */
export function fecharAoPerderFoco(input: {
  readonly texto: string;
  readonly aGravar: boolean;
}): boolean {
  return input.texto.trim() === "" && !input.aGravar;
}

export interface UltimasMensagens {
  readonly dono: string | null;
  /** Id do item da última resposta acabada do JOCA (o texto lê-se à parte). */
  readonly jocaItemId: string | null;
  readonly jocaMessageId: string | null;
}

/**
 * A última mensagem do dono e a última resposta acabada do JOCA. Com `depoisDe` (a mensagem enviada da
 * linha), só conta uma resposta que venha depois dela: os relógios das máquinas podem não bater certo.
 */
export function ultimasMensagens(
  itens: ReadonlyArray<ThreadStructureVisibleTurnItem>,
  depoisDe: string | null = null,
): UltimasMensagens {
  let dono: string | null = null;
  let jocaItemId: string | null = null;
  let jocaMessageId: string | null = null;
  let viEnviada = depoisDe === null;
  for (const { item } of itens) {
    if (item.type === "user_message" && item.createdBy === "user") {
      dono = item.text;
      if (item.messageId === depoisDe) viEnviada = true;
    } else if (item.type === "assistant_message" && !item.streaming && viEnviada) {
      jocaItemId = item.id;
      jocaMessageId = item.messageId;
    }
  }
  return { dono, jocaItemId, jocaMessageId };
}
