import * as Schema from "effect/Schema";

import { importClaudeSdk } from "./joca/sdks/claudeSdkModule.ts";

// Bundled import.meta.main is always true; imports must have no side effects.
const decodeHistoryOptions = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      dir: Schema.optionalKey(Schema.String),
      includeSystemMessages: Schema.optionalKey(Schema.Boolean),
      upToMessageId: Schema.optionalKey(Schema.String),
      title: Schema.optionalKey(Schema.String),
      agentId: Schema.optionalKey(Schema.String),
      limit: Schema.optionalKey(Schema.Number),
    }),
  ),
);

export async function runClaudeHistoryWorker(
  method: string | undefined,
  sessionId: string | undefined,
  rawOptions: string | undefined,
  sdkDirectory: string | undefined,
): Promise<void> {
  const { agentId, ...options } = decodeHistoryOptions(rawOptions ?? "{}");
  if (!sessionId) throw new Error("Claude history session id is required.");
  const { forkSession, getSessionMessages, getSubagentMessages } =
    await importClaudeSdk(sdkDirectory);
  const result =
    method === "getSessionMessages"
      ? await getSessionMessages(sessionId, options)
      : method === "forkSession"
        ? await forkSession(sessionId, options).then(async (forked) => {
            const headMessageId = await getSessionMessages(forked.sessionId, options)
              .then((messages) => messages.at(-1)?.uuid)
              .catch(() => undefined);
            return headMessageId === undefined ? forked : { ...forked, headMessageId };
          })
        : method === "getSubagentMessages" && agentId !== undefined
          ? await getSubagentMessages(sessionId, agentId, options)
          : (() => {
              throw new Error("Unknown Claude history operation.");
            })();
  process.stdout.write(JSON.stringify(result));
}
