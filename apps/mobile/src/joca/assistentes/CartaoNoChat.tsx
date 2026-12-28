import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { JocaPermissionCard, useChatAsks } from "../permissoes/CartaoDePermissao";

/** What stands above the composer while the vault asks something in this chat. */
export function CartaoNoChat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  if (!useChatAsks(props)) return null;
  return (
    <Animated.View
      className="shrink-0 px-4 pb-3"
      entering={FadeInDown.duration(220)}
      exiting={FadeOut.duration(140)}
    >
      <JocaPermissionCard {...props} />
    </Animated.View>
  );
}
