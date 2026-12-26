import { initializeGT } from "gt-i18n";

/** For programs with no interface language, such as the CLI: without this the copy helpers throw. */
export const initializeEnglishMessages = () => initializeGT({ defaultLocale: "en" });
