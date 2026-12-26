// Joca Studio — A4: menu de tamanhos agrupado por categoria, em vez do grupo único «Standard» do T3.
// As categorias são as do próprio T3 (`category` em `packages/shared/src/previewViewport.ts`), pela ordem
// do tipo dele (Desktop, Tablet, Phone): os tamanhos de computador do Joca ficam em cima.
import {
  PREVIEW_VIEWPORT_PRESETS,
  type PreviewViewportPreset,
} from "@t3tools/shared/previewViewport";

const CATEGORY_ORDER: ReadonlyArray<PreviewViewportPreset["category"]> = [
  "Desktop",
  "Tablet",
  "Phone",
];

export const JOCA_VIEWPORT_PRESET_GROUPS = CATEGORY_ORDER.map((category) => ({
  category,
  presets: PREVIEW_VIEWPORT_PRESETS.filter((preset) => preset.category === category),
})).filter((group) => group.presets.length > 0);
