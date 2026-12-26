import type { JocaMessageExtrasProps } from "@t3tools/client-runtime/state/joca-compositor";
import type { ComponentType } from "react";

export interface JocaMessagePiece {
  readonly Extras?: ComponentType<JocaMessageExtrasProps>;
}
