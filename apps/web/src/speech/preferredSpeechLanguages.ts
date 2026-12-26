import { getLocale } from "gt-react";

import { DEFAULT_LOCALE } from "../i18n/locales";

// Packaged desktop pins `navigator.languages` to en-US, so the OS's own list leads. A translated
// app comes before both: the person reads it in the language they speak. English proves nothing.
export function preferredSpeechLanguages() {
  const bridge = window.desktopBridge;
  let system = bridge?.getPreferredSystemLanguages?.() ?? [];
  if (!system.length) {
    const locale = bridge?.getSystemLocale?.();
    if (locale) system = [locale];
  }
  const app = getLocale();
  return [...(app === DEFAULT_LOCALE ? [] : [app]), ...system, ...navigator.languages].map(
    (tag) => tag.toLowerCase().split(/[-_]/)[0]!,
  );
}
