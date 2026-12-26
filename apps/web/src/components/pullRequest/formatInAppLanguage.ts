import { formatDiffCount } from "@t3tools/client-runtime/diff-count";

import { getFormattingLocale } from "../../i18n/runtime";

/** In the app's language, not the browser's. */
export const formatInAppLanguage = (count: number): string =>
  formatDiffCount(count, getFormattingLocale());
