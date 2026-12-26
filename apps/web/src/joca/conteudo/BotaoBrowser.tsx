import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Globe2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

import {
  type JocaBrowserTarget,
  openInJocaBrowser,
  useCanOpenInJocaBrowser,
  useCanReadPreviews,
} from "./abrir";

/** "Open in Joca Browser". Shows nothing where that browser cannot open. */
export function JocaBrowserButton(props: {
  readonly threadRef: ScopedThreadRef | null | undefined;
  readonly target: JocaBrowserTarget | null;
  /** `glass` reads over a picture or a page. */
  readonly variant?: "ghost-muted" | "glass";
}) {
  const gt = useGT();
  const threadRef = props.threadRef ?? null;
  const available = useCanOpenInJocaBrowser(threadRef);
  const canRead = useCanReadPreviews(threadRef);
  const [opening, setOpening] = useState(false);
  const { target } = props;
  if (!available || threadRef === null || target === null) return null;
  if (target._tag !== "page" && target._tag !== "url" && !canRead) return null;
  const label = gt`Open in Joca Browser`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-xs"
          variant={props.variant ?? "ghost-muted"}
          aria-label={label}
          disabled={opening}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            setOpening(true);
            void openInJocaBrowser(threadRef, target).finally(() => setOpening(false));
          }}
        />
      }
      label={label}
    >
      <Globe2Icon />
    </SharedTooltipTrigger>
  );
}

/** Places the button on the corner of a picture, video or page inside a `group/joca-media`. */
export const JOCA_MEDIA_BUTTON_CLASS_NAME =
  "absolute end-2 top-2 z-20 flex opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/joca-media:opacity-100 pointer-coarse:opacity-100";
