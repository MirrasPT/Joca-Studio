// Generate endpoints return 403 on the free tier; use and remove a temporary prompt session.
import { AbsolutePath, Location, Model, Provider, Session } from "@opencode/client/effect";
import { TextGenerationError } from "@t3tools/contracts";
import * as NodeURL from "node:url";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { isProviderNativeImageAttachment } from "@t3tools/provider-core/server/attachmentPrompt";
import { modelAccount } from "@t3tools/provider-core/server/modelAccount";
import {
  TextGenerationGate,
  TextGenerationMeter,
} from "@t3tools/provider-core/server/textGenerationMeter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as OpenCode2Server from "./OpenCode2Server.ts";
import * as OpenCodeRuntime from "../OpenCodeRuntime.ts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

const isTextGenerationError = Schema.is(TextGenerationError);

const GENERATION_TIMEOUT = "3 minutes";

// Free models refuse denied read/shell permissions; ask and reject requests as they arrive.
const GENERATION_PERMISSIONS = [{ action: "*", resource: "*", effect: "ask" }] as const;

// Provider error text stays in cause, outside detail.
type Outcome =
  | { readonly _tag: "text"; readonly text: string }
  | { readonly _tag: "failed"; readonly detail: string; readonly cause?: unknown };

const LIMIT_TYPES = new Set([
  "provider.rate-limit",
  "provider.go-limit",
  "provider.chatgpt-limit",
  "provider.chatgpt-workspace-limit",
  "provider.budget-limit",
  "provider.model-budget-limit",
]);

const failedExecutionDetail = (error: {
  readonly type: string;
  readonly status?: number | undefined;
}) => {
  if (error.type === "provider.free-limit") {
    return "OpenCode's free usage limit was reached. Connect a provider in OpenCode or switch models.";
  }
  if (
    error.type === "provider.auth" ||
    error.type === "provider.go-access" ||
    error.status === 401 ||
    error.status === 403
  ) {
    return "The model provider rejected the credentials. Check the provider's sign-in or API key in OpenCode.";
  }
  if (LIMIT_TYPES.has(error.type) || error.status === 429) {
    return "The model provider's usage or rate limit was reached. Try again later.";
  }
  if (error.type === "provider.no-route") {
    return "The selected model is not available. Choose another model.";
  }
  if (error.type === "aborted") return "OpenCode stopped the generation.";
  if (error.status !== undefined) {
    return `The model provider failed the request (HTTP ${error.status}).`;
  }
  return "OpenCode could not generate the text.";
};

/** What pays for a model, or undefined when the server does not settle it. */
const readAccount = Effect.fn("Opencode2TextGeneration.readAccount")(
  function* (
    client: OpenCode2Server.OpenCode2Connection["client"],
    directory: string,
    model: OpenCodeRuntime.ParsedOpenCodeModelSlug,
  ) {
    const location = { directory };
    const providerID = Provider.ID.make(model.providerID);
    const { data: provider } = yield* client.provider.get({ providerID, location });
    const connections =
      provider.integrationID === undefined
        ? []
        : (yield* client.integration.get({ integrationID: provider.integrationID, location })).data
            .connections;
    const methods = connections.map((connection) =>
      connection.type === "env" ? "key" : connection.method,
    );
    const { data: models } = yield* client.model.list({ location });
    const priced = models.some(
      (candidate) =>
        candidate.providerID === providerID &&
        candidate.id === model.modelID &&
        candidate.cost.some((cost) => cost.input > 0 || cost.output > 0),
    );
    const { baseURL } = provider.settings ?? {};
    return modelAccount({
      providerId: model.providerID,
      // A price only means a key is billed when no account sign-in could be the one in use.
      signIn:
        methods.length === 0
          ? undefined
          : methods.every((method) => method === "oauth")
            ? "account"
            : priced && methods.every((method) => method === "key")
              ? "key"
              : undefined,
      baseUrl: typeof baseURL === "string" ? baseURL : undefined,
    });
  },
  Effect.timeout("10 seconds"),
  // Not knowing is no reason to stop: the ledger records it as unknown.
  Effect.orElseSucceed(() => undefined),
);

const runOnServer = Effect.fn("Opencode2TextGeneration.runOnServer")(function* (
  connection: OpenCode2Server.OpenCode2Connection,
  input: TextGenerationOperations.Request<Schema.Top>,
) {
  const { resolveAttachmentPath } = yield* ProviderHost.ProviderHost;
  const fileSystem = yield* FileSystem.FileSystem;
  const { client } = connection;
  const parsed = OpenCodeRuntime.parseOpenCodeModelSlug(input.modelSelection.model);
  if (parsed === null) {
    return yield* new TextGenerationError({
      operation: input.operation,
      detail: "OpenCode model selection must use the 'provider/model' format.",
    });
  }
  const variant = OpenCodeRuntime.openCodeVariant(input.modelSelection);
  // What pays for it is settled before anything is sent, so a paid model meets the cap first.
  const account = yield* readAccount(client, input.cwd, parsed);
  if (!(yield* (yield* TextGenerationGate)(account))) {
    return yield* new TextGenerationError({
      operation: input.operation,
      detail: "The monthly spending cap leaves no room for this.",
    });
  }
  // Every step is charged, also those of a generation that fails or is cancelled.
  const report = yield* TextGenerationMeter;
  let used: { input: number; cached: number; output: number; costUsd: number } | undefined;
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      if (used === undefined) return;
      report({
        inputTokens: used.input,
        cachedInputTokens: used.cached,
        outputTokens: used.output,
        ...(used.costUsd > 0 ? { costUsd: used.costUsd } : {}),
        ...(account === undefined ? {} : { account }),
      });
    }),
  );
  const outcome = yield* Deferred.make<Outcome>();
  let sessionId: string | undefined;
  const texts = new Map<string, string>();
  // Subscribed first: the stream is volatile, and the reply arrives on it.
  const events = yield* connection.events;
  yield* events.pipe(
    Stream.runForEach((event) => {
      // An execution end a newer server sent in a shape this build cannot
      // read still ends the generation, as it ends a turn in the adapter.
      if (event.type === "unreadable.execution.ended") {
        if (event.sessionID !== sessionId) return Effect.void;
        return Deferred.succeed(
          outcome,
          event.executionType === "session.execution.succeeded"
            ? { _tag: "text", text: [...texts.values()].join("\n").trim() }
            : {
                _tag: "failed",
                detail: "OpenCode ended the generation in a way this version cannot read.",
                cause: event,
              },
        );
      }
      if (
        sessionId === undefined ||
        !("data" in event) ||
        !("sessionID" in event.data) ||
        event.data.sessionID !== sessionId
      ) {
        return Effect.void;
      }
      switch (event.type) {
        case "session.text.ended":
          texts.set(`${event.data.assistantMessageID}:${event.data.ordinal}`, event.data.text);
          return Effect.void;
        case "session.step.ended":
        case "session.step.failed": {
          const { tokens, cost } = event.data;
          if (tokens !== undefined) {
            used = {
              input: (used?.input ?? 0) + tokens.input + tokens.cache.read + tokens.cache.write,
              cached: (used?.cached ?? 0) + tokens.cache.read,
              output: (used?.output ?? 0) + tokens.output + tokens.reasoning,
              costUsd: (used?.costUsd ?? 0) + (cost ?? 0),
            };
          }
          return Effect.void;
        }
        case "permission.asked":
          return client.permission
            .reply({
              sessionID: event.data.sessionID,
              requestID: event.data.id,
              decision: "reject",
              message: "Tools are not available while generating text.",
            })
            .pipe(Effect.ignore({ log: true }));
        case "session.execution.succeeded":
          return Deferred.succeed(outcome, {
            _tag: "text",
            text: [...texts.values()].join("\n").trim(),
          });
        case "session.execution.failed":
          return Deferred.succeed(outcome, {
            _tag: "failed",
            detail: failedExecutionDetail(event.data.error),
            cause: event.data.error,
          });
        case "session.execution.interrupted":
          return Deferred.succeed(outcome, {
            _tag: "failed",
            detail: "OpenCode stopped the generation.",
          });
        default:
          return Effect.void;
      }
    }),
    // The reply only arrives on this stream, so a lost stream ends the wait.
    Effect.exit,
    Effect.flatMap((exit) =>
      Deferred.succeed(outcome, {
        _tag: "failed",
        detail: "The OpenCode event stream was lost.",
        cause: exit,
      }),
    ),
    Effect.forkScoped,
  );
  // The limit covers creating the session and sending the prompt as well, since
  // either request can stall while the event stream stays connected.
  const generate = Effect.gen(function* () {
    const session = yield* client.session.create({
      title: `T3 Code ${input.operation}`,
      location: Location.PublicRef.make({ directory: AbsolutePath.make(input.cwd) }),
      model: Model.Ref.make({
        providerID: Provider.ID.make(parsed.providerID),
        id: Model.ID.make(parsed.modelID),
        ...(variant === undefined ? {} : { variant: Model.VariantID.make(variant) }),
      }),
      permissions: GENERATION_PERMISSIONS,
    });
    sessionId = session.id;
    yield* Effect.addFinalizer(() =>
      client.session
        .remove({ sessionID: session.id })
        .pipe(Effect.timeout("5 seconds"), Effect.ignore({ log: true })),
    );
    const images: Array<{ uri: string; name: string }> = [];
    // As in the adapter: an external server may not share T3's attachment directory, and
    // OpenCode rejects the whole prompt if an attached file is missing.
    for (const attachment of connection.external ? [] : (input.attachments ?? [])) {
      if (!isProviderNativeImageAttachment(attachment)) continue;
      const path = resolveAttachmentPath(attachment);
      if (path === null) continue;
      const exists = yield* fileSystem.exists(path).pipe(Effect.orElseSucceed(() => false));
      if (exists) images.push({ uri: NodeURL.pathToFileURL(path).href, name: attachment.name });
    }
    yield* client.session.prompt({
      sessionID: session.id,
      text: input.prompt,
      ...(images.length === 0 ? {} : { files: images }),
    });
    return yield* Deferred.await(outcome);
  });
  const result = yield* generate.pipe(
    Effect.timeoutOrElse({
      duration: GENERATION_TIMEOUT,
      orElse: () =>
        (sessionId === undefined
          ? Effect.void
          : client.session
              .interrupt({ sessionID: Session.ID.make(sessionId) })
              .pipe(Effect.timeout("5 seconds"), Effect.ignore)
        ).pipe(
          Effect.as<Outcome>({
            _tag: "failed",
            detail: "OpenCode did not finish generating in time.",
          }),
        ),
    }),
  );
  if (result._tag === "failed") {
    return yield* new TextGenerationError({
      operation: input.operation,
      detail: result.detail,
      ...(result.cause === undefined ? {} : { cause: result.cause }),
    });
  }
  if (result.text.length === 0) {
    return yield* new TextGenerationError({
      operation: input.operation,
      detail: "OpenCode returned empty output.",
    });
  }
  return result.text;
}, Effect.scoped);

export const make = Effect.fn("OpenCode2TextGeneration.make")(function* () {
  const server = yield* OpenCode2Server.OpenCode2Server;
  const host = yield* ProviderHost.ProviderHost;
  const fileSystem = yield* FileSystem.FileSystem;
  const run: TextGenerationOperations.Runner = (input) =>
    server
      .withConnection((connection) => runOnServer(connection, input))
      .pipe(
        Effect.provideService(ProviderHost.ProviderHost, host),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.mapError((cause) =>
          isTextGenerationError(cause)
            ? cause
            : new TextGenerationError({
                operation: input.operation,
                detail: "OpenCode text generation failed.",
                cause,
              }),
        ),
        Effect.flatMap((raw) => TextGenerationOperations.decodeJsonReply(input, "OpenCode", raw)),
      );
  return TextGenerationOperations.fromRunner(
    "OpenCode2TextGeneration",
    TextGenerationOperations.withoutInvestigation("OpenCode", run),
  );
});
