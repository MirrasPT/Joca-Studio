import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";

import { startMemorySync } from "./sincronizar";

export const start: JocaStart = () => startMemorySync();
