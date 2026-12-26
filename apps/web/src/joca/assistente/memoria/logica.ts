// Joca Studio — MEM: rótulos do ecrã da memória do JOCA (puros, testáveis sem o GT).
import type {
  JocaMemoryPending,
  JocaMemoryReview,
  JocaMemoryScope,
  JocaMemoryTarget,
  JocaMemoryThreat,
} from "@t3tools/contracts";
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";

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

export function alvoTitulo(
  file: { readonly target: JocaMemoryTarget; readonly scope?: JocaMemoryScope | undefined },
  resolve: MessageResolver = mSource,
): string {
  if (file.scope?.type === "project") return resolve(msg`About this project`);
  return file.target === "owner" ? resolve(msg`About you`) : resolve(msg`The assistant's notes`);
}

/** A entrada como fica se o dono aprovar: troca só o primeiro `oldText`, como o servidor. */
export function propostaDoPendente(pending: JocaMemoryPending): string | null {
  if (pending.action === "remove") return null;
  // A new memory waiting for a yes: there is no entry to change yet.
  if (pending.entry === "") return pending.content ?? null;
  return pending.entry.replace(pending.oldText.trim(), () => pending.content ?? "");
}

export function rotuloDaRevisao(
  review: JocaMemoryReview | null,
  agora: number,
  resolve: MessageResolver = mSource,
): string | null {
  if (review === null) return null;
  const when = formatRelativeTimeLabel(review.at, resolve, agora);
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
