import { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** A token an older app saved for a T3 Connect address. Only decoded, so its catalog still opens. */
export class RemoteDpopAccessToken extends Schema.Class<RemoteDpopAccessToken>(
  "@t3tools/client-runtime/authorization/RemoteDpopAccessToken",
)({
  environmentId: EnvironmentId,
  accountId: Schema.optionalKey(Schema.String),
  label: Schema.String,
  endpoint: Schema.Struct({
    httpBaseUrl: Schema.String,
    wsBaseUrl: Schema.String,
    providerKind: Schema.String,
  }),
  accessToken: Schema.String,
  expiresAtEpochMs: Schema.Number,
  dpopThumbprint: Schema.String,
}) {}
