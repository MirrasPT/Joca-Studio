// Joca Studio — U7: o `TimelineRowActivityCtx` do T3 mais a linha que leva o olho, num só elemento,
// para a `MessagesTimeline.tsx` trocar só a etiqueta (sem reindentar a árvore do T3).
import type { ReactNode } from "react";

import {
  TimelineRowActivityCtx,
  type TimelineRowActivityState,
} from "../../components/chat/timelineRowContext";
import { LinhaDoOlhoCtx } from "./linhaDoOlho";

export function AtividadeComOlho(props: {
  readonly value: TimelineRowActivityState;
  readonly olho: string | null;
  readonly children: ReactNode;
}) {
  return (
    <TimelineRowActivityCtx value={props.value}>
      <LinhaDoOlhoCtx value={props.olho}>{props.children}</LinhaDoOlhoCtx>
    </TimelineRowActivityCtx>
  );
}
