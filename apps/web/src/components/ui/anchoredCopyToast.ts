import type { RefObject } from "react";
import { type M, msg } from "gt-react";

import { anchoredToastManager } from "./toast";
import { textoDoEcra } from "~/joca/i18n/texto";

export const ANCHORED_COPY_TOAST_TIMEOUT_MS = 1000;

export function showAnchoredCopyErrorToast(
  ref: RefObject<HTMLButtonElement | null>,
  error: Error,
  m: M,
) {
  if (!ref.current) return;
  anchoredToastManager.add({
    type: "error",
    positionerProps: {
      anchor: ref.current,
    },
    title: m(msg("Failed to copy")),
    description: textoDoEcra(error.message),
  });
}
