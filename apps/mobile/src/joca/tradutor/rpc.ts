import { useAtomValue } from "@effect/atom-react";
import {
  createTranslator,
  keepTranslations,
  watchTranslator,
  translatorChoices,
} from "@t3tools/client-runtime/state/joca-compositor";
import type { EnvironmentId, ServerConfig, ThreadId } from "@t3tools/contracts";
import { File, Paths } from "expo-file-system";
import { useEffect, useSyncExternalStore } from "react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../state/server";

const draftsFile = () => new File(Paths.document, "joca-traducoes.json");
keepTranslations({
  load: () => {
    try {
      const file = draftsFile();
      return file.exists ? file.textSync() : null;
    } catch {
      return null;
    }
  },
  save: (value) => {
    try {
      draftsFile().write(value);
    } catch {
      // A full phone only costs the undo after the app restarts.
    }
  },
});
const supports = (config: ServerConfig | undefined) =>
  config?.environment.capabilities.jocaTranslator === true;
export const translator = createTranslator(
  connectionAtomRuntime,
  appAtomRegistry,
  (environmentId) => supports(appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)),
);
/** Machines with the translator, for lists that cover all of them. */
export function useTranslatorMachines() {
  return [...useAtomValue(environmentServerConfigsAtom)].flatMap(([environmentId, config]) =>
    supports(config) ? [environmentId] : [],
  );
}
export function useTranslationOptions(environmentId: EnvironmentId, threadId: ThreadId) {
  const allowed = useAtomValue(translator.prepare.permissionAtom(environmentId));
  const canTranslate =
    useAtomValue(environmentServerConfigsAtom, (configs) => supports(configs.get(environmentId))) &&
    allowed;
  const options = useSyncExternalStore(watchTranslator, () =>
    translatorChoices({ environmentId, threadId }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read this chat's overrides from its server when it opens
  useEffect(() => {
    if (canTranslate)
      void translator
        .preferences({ environmentId, threadId })
        .catch(() => console.warn("[joca] Translator preferences unavailable"));
  }, [canTranslate, environmentId, threadId]);
  return { canTranslate, options };
}
