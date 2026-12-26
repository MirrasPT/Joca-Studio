// T3 Connect is gone, but what it stored stays on disk: live credentials of another company's
// service. Every start removes them, by the exact names the 1.0.30 code created, never with a
// `cloud-*` sweep: `environment-uptime` and anything added later must survive.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { forkParked } from "../serverActivation.ts";

const CONNECT_SECRETS = [
  "cloud-agent-activity-pending-removals",
  "cloud-cli-desired-link",
  "cloud-cli-oauth-token",
  "cloud-endpoint-confirmed-origin",
  "cloud-endpoint-http2-fallback",
  "cloud-endpoint-runtime-config",
  "cloud-hold-webhooks-while-offline",
  "cloud-host-request",
  "cloud-link-ed25519-key-pair",
  "cloud-link-ed25519-private-key",
  "cloud-link-ed25519-public-key",
  "cloud-link-revoked",
  "cloud-linked-user-id",
  "cloud-mint-ed25519-public-key",
  "cloud-publish-agent-activity",
  "cloud-relay-environment-credential",
  "cloud-relay-issuer",
  "cloud-relay-url",
];

/** One-time markers: a fixed prefix, then the SHA-256 of the proof. */
const CONNECT_MARKER_FILE = /^cloud-(?:mint|health)-(?:nonce|jti)-[0-9a-f]{64}\.bin$/;

export const removeConnectSecrets = Effect.fn("connectLeftovers.removeSecrets")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { secretsDir } = yield* ServerConfig.ServerConfig;
  const markers = (yield* fileSystem.readDirectory(secretsDir))
    .filter((file) => CONNECT_MARKER_FILE.test(file))
    .map((file) => file.slice(0, -".bin".length));
  // One that cannot be removed does not keep the others.
  const [, failures] = yield* Effect.partition(
    [...CONNECT_SECRETS, ...markers],
    Effect.fnUntraced(function* (name) {
      const info = yield* fileSystem
        .lstat(path.join(secretsDir, `${name}.bin`))
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
      // `remove` also deletes an empty directory, which Connect never made.
      if (info !== undefined && info.type !== "Directory") yield* secrets.remove(name);
    }),
  );
  if (failures.length > 0) {
    yield* Effect.logWarning("Could not remove some T3 Connect secrets.", {
      failed: failures.length,
      cause: failures[0],
    });
  }
});

export const layer = Layer.effectDiscard(
  forkParked(
    // Parked until this version is committed, so a rolled back update still finds its keys.
    removeConnectSecrets().pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove the T3 Connect secrets.", { cause }),
      ),
    ),
  ),
);
