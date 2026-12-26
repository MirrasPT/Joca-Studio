import type { JocaHost } from "@t3tools/client-runtime/state/joca-casa";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function textoFora(host: JocaHost, resolve: MessageResolver = mSource): string {
  return resolve(msg`The assistant lives on ${{ name: host.label }}, which isn't connected.`);
}
