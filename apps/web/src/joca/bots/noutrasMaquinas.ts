import { createBotsElsewhereAtom } from "@t3tools/client-runtime/state/joca-bots";

import { connectionAtomRuntime } from "../../connection/runtime";

export const botsElsewhere = createBotsElsewhereAtom(connectionAtomRuntime);
