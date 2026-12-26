import * as Context from "effect/Context";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { AuthClientMetadata } from "@t3tools/contracts";

import { type AuthPairingLinkRepositoryError, PersistenceSqlError } from "./Errors.ts";

export const AuthConnectDeviceRecord = Schema.Struct({
  proofKeyThumbprint: Schema.String,
  client: Schema.NullOr(Schema.fromJsonString(AuthClientMetadata)),
  approvedAt: Schema.DateTimeUtcFromString,
});
export type AuthConnectDeviceRecord = typeof AuthConnectDeviceRecord.Type;

const ThumbprintInput = Schema.Struct({ proofKeyThumbprint: Schema.String });

const RemoveAllExceptInput = Schema.Struct({
  keepProofKeyThumbprint: Schema.NullOr(Schema.String),
});

/** Device keys T3 Connect trusted here before it was removed. Listed so they can be revoked. */
export class AuthConnectDeviceRepository extends Context.Service<
  AuthConnectDeviceRepository,
  {
    readonly list: () => Effect.Effect<
      ReadonlyArray<AuthConnectDeviceRecord>,
      AuthPairingLinkRepositoryError
    >;
    readonly remove: (
      proofKeyThumbprint: string,
    ) => Effect.Effect<boolean, AuthPairingLinkRepositoryError>;
    readonly removeAllExcept: (
      keepProofKeyThumbprint: string | null,
    ) => Effect.Effect<number, AuthPairingLinkRepositoryError>;
  }
>()("t3/persistence/AuthConnectDevices/AuthConnectDeviceRepository") {}

const sqlError = (operation: string) => (cause: unknown) =>
  new PersistenceSqlError({ operation, cause });

/** @public */
export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const listRows = SqlSchema.findAll({
    Request: Schema.Void,
    Result: AuthConnectDeviceRecord,
    execute: () =>
      sql`
        SELECT
          proof_key_thumbprint AS "proofKeyThumbprint",
          client_json AS "client",
          approved_at AS "approvedAt"
        FROM auth_connect_devices
        ORDER BY approved_at DESC, proof_key_thumbprint
      `,
  });

  const removeRows = SqlSchema.findAll({
    Request: ThumbprintInput,
    Result: Schema.Struct({ proofKeyThumbprint: Schema.String }),
    execute: ({ proofKeyThumbprint }) =>
      sql`
        DELETE FROM auth_connect_devices
        WHERE proof_key_thumbprint = ${proofKeyThumbprint}
        RETURNING proof_key_thumbprint AS "proofKeyThumbprint"
      `,
  });

  const removeAllExceptRows = SqlSchema.findAll({
    Request: RemoveAllExceptInput,
    Result: Schema.Struct({ proofKeyThumbprint: Schema.String }),
    execute: ({ keepProofKeyThumbprint }) =>
      sql`
        DELETE FROM auth_connect_devices
        WHERE proof_key_thumbprint IS NOT ${keepProofKeyThumbprint}
        RETURNING proof_key_thumbprint AS "proofKeyThumbprint"
      `,
  });

  const list: AuthConnectDeviceRepository["Service"]["list"] = () =>
    listRows(undefined).pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError(sqlError("AuthConnectDeviceRepository.list")),
    );

  const remove: AuthConnectDeviceRepository["Service"]["remove"] = (proofKeyThumbprint) =>
    removeRows({ proofKeyThumbprint }).pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError(sqlError("AuthConnectDeviceRepository.remove")),
    );

  const removeAllExcept: AuthConnectDeviceRepository["Service"]["removeAllExcept"] = (
    keepProofKeyThumbprint,
  ) =>
    removeAllExceptRows({ keepProofKeyThumbprint }).pipe(
      Effect.map((rows) => rows.length),
      Effect.mapError(sqlError("AuthConnectDeviceRepository.removeAllExcept")),
    );

  return {
    list,
    remove,
    removeAllExcept,
  } satisfies AuthConnectDeviceRepository["Service"];
});

export const layer = Layer.effect(AuthConnectDeviceRepository, make);
