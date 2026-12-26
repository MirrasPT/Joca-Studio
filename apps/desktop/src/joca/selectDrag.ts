// Joca Studio T3 — U4: in the Select tool a click selects the element under the cursor and a drag
// draws a crop zone. Same threshold as the old Joca Studio (desktop/src/panel/annotate/model.ts:353-356).
import type { PreviewAnnotationRect } from "@t3tools/contracts";

const SELECT_DRAG_MIN_SIDE = 8;

export const isSelectDrag = (rect: PreviewAnnotationRect): boolean =>
  rect.width >= SELECT_DRAG_MIN_SIDE && rect.height >= SELECT_DRAG_MIN_SIDE;
