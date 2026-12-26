import type { JocaStart } from "@t3tools/client-runtime/joca/arranque";

import { listenForPreviewOpen } from "./abrir";

export const start: JocaStart = () => listenForPreviewOpen();
