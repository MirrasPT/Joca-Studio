import {
  ClientThumbnailCache,
  createJocaFiles,
} from "@t3tools/client-runtime/state/joca-ficheiros";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";

export const jocaFilesFor = createJocaFiles(appAtomRegistry, connectionAtomRuntime);

export const thumbnailCache = new ClientThumbnailCache({
  maxEntries: 120,
  maxBytes: 16 * 1024 * 1024,
});
