// JOCA: M-PREVIEW — the way back from a page on this device to the environment's streamed browser.
import { StackActions, useNavigation } from "@react-navigation/native";
import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { msg, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { previewEnvironment, useThreadServerBrowserTabs } from "../../state/preview";
import { useAtomCommand } from "../../state/use-atom-command";
import { streamedTabForPage } from "./browserTabs";

/**
 * Shows a page in the streamed browser: the tab it came from or one at the same address, else a
 * new tab opened there. `replace` swaps the current screen, so going back and forth never stacks.
 */
export function useOpenStreamedPage(environmentId: EnvironmentId, threadId: string | undefined) {
  const navigation = useNavigation();
  const m = useMessages();
  const { tabs } = useThreadServerBrowserTabs({
    environmentId,
    threadId: ThreadId.make(threadId || "none"),
    enabled: threadId !== undefined,
  });
  const open = useAtomCommand(previewEnvironment.open, "browser tab open");
  if (threadId === undefined) return null;
  return async (page: { readonly url: string; readonly tabId?: string }, replace: boolean) => {
    const show = (tabId: string) => {
      const params = { environmentId, threadId, tabId };
      if (replace) navigation.dispatch(StackActions.replace("ThreadBrowserPreview", params));
      else navigation.navigate("ThreadBrowserPreview", params);
    };
    const existing = streamedTabForPage(tabs, page);
    if (existing) return show(existing.tabId);
    const result = await open({
      environmentId,
      input: { threadId: ThreadId.make(threadId), url: page.url, runtime: "server" },
    });
    if (result._tag === "Success") return show(result.value.tabId);
    if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(m(msg("Could not open this page in the streamed browser")));
    }
  };
}
