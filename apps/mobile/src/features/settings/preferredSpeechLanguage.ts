import { DEFAULT_LOCALE } from "../../i18n/locales";

const deviceLocale = () => new Intl.DateTimeFormat().resolvedOptions().locale;

/**
 * What the recommended model must transcribe. A translated app comes before the device: the person
 * reads it in the language they speak. English proves nothing.
 */
export const preferredSpeechLanguage = (appLocale: string, device = deviceLocale()): string =>
  (appLocale === DEFAULT_LOCALE ? device : appLocale).split("-")[0]!.toLowerCase();
