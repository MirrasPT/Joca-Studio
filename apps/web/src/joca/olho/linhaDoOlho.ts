// Joca Studio — U7: qual linha da conversa leva o olho animado. Uma só: a última que está a acontecer
// agora, com as mesmas condições que ligam a animação em `TimelineWorkGroupRows.tsx` (`LiveActivityRow`).
import { createContext } from "react";

import type { MessagesTimelineRow } from "../../components/chat/MessagesTimeline.logic";
import { workEntryDisplayIndicatesToolFailure } from "../../session-logic";

export function linhaDoOlho(
  rows: ReadonlyArray<MessagesTimelineRow>,
  aprovacoesPendentes: number,
): string | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]!;
    if (row.kind === "thinking" && aprovacoesPendentes === 0) return row.id;
    if (
      row.kind === "work-live" &&
      row.active &&
      !workEntryDisplayIndicatesToolFailure(row.entry)
    ) {
      return row.id;
    }
  }
  return null;
}

export const LinhaDoOlhoCtx = createContext<string | null>(null);
