import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AvisoDeLeituraNoChat } from "../permissoes/AvisoDeLeitura";
import { JocaPermissionCard, useChatAsks } from "../permissoes/CartaoDePermissao";

/** What stands above the composer: the model's warning, and the permission card while something is asked. */
export function CartaoNoChat(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const asks = useChatAsks(props);
  return (
    <>
      <AvisoDeLeituraNoChat {...props} />
      {asks ? (
        <Animated.View
          className="shrink-0 px-4 pb-3"
          entering={FadeInDown.duration(220)}
          exiting={FadeOut.duration(140)}
        >
          <JocaPermissionCard {...props} />
        </Animated.View>
      ) : null}
    </>
  );
}
