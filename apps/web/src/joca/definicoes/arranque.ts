import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";

import { startPersonSync } from "./pessoa";

export const start: JocaStart = startPersonSync;
