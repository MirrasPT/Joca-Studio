import { useAtomValue } from "@effect/atom-react";
import {
  createTranslator,
  keepTranslations,
  watchTranslator,
  translatorChoices,
} from "@t3tools/client-runtime/state/joca-compositor";
import type { EnvironmentId, ServerConfig, ThreadId } from "@t3tools/contracts";
import { useEffect, useSyncExternalStore } from "react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentServerConfigsAtom } from "../../state/server";

const STORAGE_KEY = "joca:translation-drafts";
keepTranslations({
  load: () => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  },
  save: (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Blocked or full storage only costs the undo after a reload.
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
