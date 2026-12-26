import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";
import * as SecureStore from "expo-secure-store";

import { removeConnectKeys } from "./connectKeys";

export const start: JocaStart = () => {
  removeConnectKeys(SecureStore.deleteItemAsync);
  return undefined;
};
