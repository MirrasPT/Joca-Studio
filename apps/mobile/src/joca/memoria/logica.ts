// Joca Studio — MOVEL-JOCA: rótulos e operações do ecrã da memória do JOCA no telemóvel (puros). Os rótulos
// são os da web (`apps/web/src/joca/assistente/memoria/logica.ts`, MEM), com o `msg` do telemóvel.
import type {
  JocaMemoryEntry,
  JocaMemoryOperation,
  JocaMemoryPending,
  JocaMemoryReview,
  JocaMemoryThreat,
} from "@t3tools/contracts";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import { formatarQuando } from "../avisos/logica";

export function ocupacao(used: number, limit: number, resolve: MessageResolver = mSource) {
  const percent = limit > 0 ? Math.round((used / limit) * 100) : 0;
  return {
    percent,
    label: resolve(msg`${{ percent }}% · ${{ used }} of ${{ limit }} characters`),
  };
}

export function motivoDaAmeaca(
  threat: JocaMemoryThreat,
  resolve: MessageResolver = mSource,
): string {
  switch (threat) {
    case "hidden-instruction":
      return resolve(msg`it looks like a hidden instruction`);
    case "secret":
      return resolve(msg`it looks like a secret`);
    case "exfiltration":
      return resolve(msg`it sends data elsewhere`);
    case "invisible-characters":
      return resolve(msg`it has invisible characters`);
  }
}

/** A entrada como fica se o dono aprovar: troca só o primeiro `oldText`, como o servidor. */
export function propostaDoPendente(pending: JocaMemoryPending): string | null {
  if (pending.action === "remove") return null;
  return pending.entry.replace(pending.oldText.trim(), () => pending.content ?? "");
}

/** A data vem absoluta: o telemóvel não tem o «há 5 min» da web. */
export function rotuloDaRevisao(
  review: JocaMemoryReview | null,
  resolve: MessageResolver = mSource,
  quando: (iso: string) => string = formatarQuando,
): string | null {
  if (review === null) return null;
  const when = quando(review.at);
  switch (review.outcome) {
    case "saved":
      return resolve(msg`Last review ${{ when }}: saved ${{ count: review.added }}`);
    case "nothing":
      return resolve(msg`Last review ${{ when }}: nothing new`);
    case "failed":
      return resolve(
        msg`Last review ${{ when }} failed: ${{ detail: review.detail ?? resolve(msg`Unknown error`) }}`,
      );
  }
}

/** Mudar a entrada toda; sem texto ou sem mudança não há operação. */
export function operacaoMudar(texto: string, novo: string): JocaMemoryOperation | null {
  const content = novo.trim();
  return content === "" || content === texto.trim()
    ? null
    : { action: "patch", oldText: texto, content };
}

export function operacaoTirar(texto: string): JocaMemoryOperation {
  return { action: "remove", oldText: texto };
}

export function operacaoJuntar(novo: string): JocaMemoryOperation | null {
  const content = novo.trim();
  return content === "" ? null : { action: "add", content };
}

/** What earlier versions are compared with: they never keep a written password or key. */
export function textosDeAgora(entries: ReadonlyArray<JocaMemoryEntry>): ReadonlyArray<string> {
  return entries.filter(({ secret }) => secret !== true).map(({ text }) => text);
}
