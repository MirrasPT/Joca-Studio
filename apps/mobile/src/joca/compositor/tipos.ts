import type {
  JocaComposerActionProps,
  JocaPrepareSend,
} from "@t3tools/client-runtime/state/joca-compositor";
import type { ComponentType } from "react";

export interface JocaComposerPiece {
  readonly Action?: ComponentType<JocaComposerActionProps>;
  readonly prepareSend?: JocaPrepareSend;
}
