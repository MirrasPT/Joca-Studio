import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeProviderInstanceId = Schema.decodeUnknownOption(ProviderInstanceId);

export function validateProvidersSearch(raw: Record<string, unknown>): {
  environmentId?: EnvironmentId;
  instanceId?: ProviderInstanceId | undefined;
} {
  const environmentId = Option.getOrUndefined(decodeEnvironmentId(raw.environmentId));
  return {
    ...(environmentId ? { environmentId } : {}),
    // An explicit undefined stops an invalid raw id from surviving the router's search merge.
    instanceId: Option.getOrUndefined(decodeProviderInstanceId(raw.instanceId)),
  };
}
