import { createJocaMemoryCommands } from "@t3tools/client-runtime/state/joca-memoria";

import { connectionAtomRuntime } from "../../connection/runtime";

export const memoryCommands = createJocaMemoryCommands(connectionAtomRuntime);
