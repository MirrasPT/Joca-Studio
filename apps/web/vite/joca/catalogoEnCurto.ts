import type { Plugin } from "vite-plus";

/**
 * English is the language the app is written in, so its catalog only has to carry the phrases
 * `initializeI18n` rewords: a phrase that is missing comes out of the source. Without this,
 * everyone using the app in English would download the whole catalog at startup.
 */
export function catalogoEnCurtoPlugin(): Plugin {
  return {
    name: "joca:catalogo-en-curto",
    enforce: "pre",
    transform(code, id) {
      if (!id.replaceAll("\\", "/").endsWith("/src/i18n/translations/en.json")) return undefined;
      // Wider than the two rewording functions, so it never leaves out a phrase they change.
      const reworded = Object.entries(JSON.parse(code) as Record<string, unknown>).filter(
        ([, phrase]) => /thread|t3|settings/i.test(JSON.stringify(phrase)),
      );
      return { code: JSON.stringify(Object.fromEntries(reworded)), map: null };
    },
  };
}
