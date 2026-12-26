import type { EnvironmentId } from "@t3tools/contracts";

import { useEnvironmentServerConfig } from "../../state/entities";

/** False for a machine from before previews: it neither resolves files nor isolates pages. */
export function useServesPreviews(environmentId: EnvironmentId | null): boolean {
  const config = useEnvironmentServerConfig(environmentId);
  return config?.environment.capabilities.jocaPreview === true;
}
