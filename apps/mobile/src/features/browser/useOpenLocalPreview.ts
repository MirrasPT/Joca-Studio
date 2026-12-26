import { useNavigation } from "@react-navigation/native";

import { useOpenThreadInspector } from "../threads/thread-inspector-navigation";

/** Opens an environment's localhost page on this device: in the inspector pane where there is one. */
export function useOpenLocalPreview() {
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  return (
    // JOCA: M-PREVIEW — the thread and tab let the full screen page offer the streamed view back.
    source: {
      readonly environmentId: string;
      readonly threadId: string;
      readonly tabId?: string;
      /** False where the environment has no streamed browser to go back to. */
      readonly streamed?: boolean;
    },
    url: string,
  ) => {
    const { environmentId, threadId, tabId } = source;
    if (openInspector(source, { type: "localPreview", environmentId, threadId, url })) return;
    navigation.navigate(
      "ThreadLocalPreview",
      source.streamed === false ? { environmentId, url } : { environmentId, threadId, tabId, url },
    );
  };
}
