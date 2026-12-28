// Joca Studio — what the `joca_screen_*` tools do. The assistant is the one the calling chat answers
// to, checked against the list of assistants.
import { OrchestratorMcpFailure, type JocaVirtualCommand } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { quemChama } from "../assistentes/guarda.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import { forgetHere } from "./forget.ts";
import * as JocaVirtual from "./JocaVirtual.ts";
import { AssistantScreens, screenFailure, screenName, type ScreenOwner } from "./screens.ts";
import {
  VirtualScreenPeerToolkit,
  VirtualScreenshotToolkit,
  VirtualScreenToolkit,
} from "./screenTools.ts";

const Where = Schema.Struct({ url: Schema.String, title: Schema.String });
const Looked = Schema.Struct({ ...Where.fields, text: Schema.String });
const Picture = Schema.Struct({
  ...Where.fields,
  jpeg: Schema.String,
  width: Schema.Number,
  height: Schema.Number,
});
const Aimed = Schema.Struct({
  ...Where.fields,
  label: Schema.String,
  x: Schema.optional(Schema.Number),
  y: Schema.optional(Schema.Number),
  seen: Schema.optional(Schema.String),
});

const fail = (code: OrchestratorMcpFailure["code"], message: string) =>
  new OrchestratorMcpFailure({ code, message });
const invalid = (message: string) => fail("invalid_request", message);

const read = <A>(schema: Schema.Decoder<A>, result: unknown) =>
  Schema.decodeUnknownEffect(schema)(result).pipe(
    Effect.mapError(() => fail("orchestration_error", "The screen answered in an unexpected way.")),
  );

const marked = (aimed: typeof Aimed.Type) => (aimed.seen === undefined ? {} : { seen: aimed.seen });

/** Keys that press, or delete, whatever has the keyboard. */
const PRESSES = /(?:^|\+)(?:Return|Enter|space|Delete|Backspace)$/;

const GIVEN_BACK = "The user used your screen and gave it back: this is what it shows now.";
const MOVED = "Your screen is on another machine now: look again before acting.";

/** The assistant a chat here answers to, and only one that exists. */
export const makeOwner = Effect.gen(function* () {
  const assistants = yield* Effect.serviceOption(JocaAssistentes.JocaAssistentes);
  return Effect.gen(function* () {
    const { thread, assistant, environmentId } = yield* McpInvocationContext.McpInvocationContext;
    if (thread === undefined || assistant === undefined || assistant.id === null) {
      return yield* fail("capability_denied", "Only an assistant has a screen of its own.");
    }
    let title = "Assistant";
    // One that lives elsewhere is in that machine's list, and the link vouches for it.
    if (assistant.environmentId === null) {
      if (Option.isNone(assistants)) {
        return yield* fail("capability_denied", "Assistants are not available.");
      }
      const found = (yield* assistants.value.listar.pipe(
        Effect.mapError(() => fail("orchestration_error", "Could not read the assistants.")),
      )).find((one) => one.id === assistant.id && one.state === "ready");
      if (found === undefined) {
        return yield* fail("capability_denied", "This assistant no longer exists.");
      }
      title = found.name;
    }
    const owner: ScreenOwner = {
      assistantId: assistant.id,
      home: assistant.environmentId,
      environmentId,
      threadId: thread.threadId,
      title,
    };
    return owner;
  });
});

/** One call's commands, and what changed under the assistant meanwhile. */
const makeSession = Effect.gen(function* () {
  const screens = yield* AssistantScreens;
  const owner = yield* makeOwner;
  return Effect.gen(function* () {
    const who = yield* owner;
    const seen = { handedBack: false, moved: false };
    const send = (command: JocaVirtualCommand) =>
      screens.run(who, command).pipe(
        Effect.map((done) => {
          seen.handedBack ||= done.handedBack;
          seen.moved ||= done.moved;
          return done.result;
        }),
      );
    const note = () =>
      [seen.handedBack ? GIVEN_BACK : "", seen.moved ? MOVED : ""].filter(Boolean).join(" ");
    return { send, note };
  });
});

export const layer = McpToolAccess.toLayer(
  VirtualScreenToolkit,
  Effect.gen(function* () {
    const session = yield* makeSession;
    return {
      joca_screen_observe: McpToolAccess.readsAsCaller(() =>
        Effect.gen(function* () {
          const { send, note } = yield* session;
          const page = yield* read(Looked, yield* send({ op: "look" }));
          const said = note();
          return { ...page, text: said ? `${said}\n${page.text}` : page.text };
        }),
      ),
      joca_screen_act: McpToolAccess.actsAsCaller((input) =>
        Effect.gen(function* () {
          const { send, note } = yield* session;
          const aim = (target: { ref?: number; x?: number; y?: number; focused?: boolean }) =>
            send({ op: "aim", ...target }).pipe(Effect.flatMap((result) => read(Aimed, result)));
          const run = Effect.gen(function* () {
            switch (input.action) {
              case "open": {
                const url = input.url?.trim();
                if (!url) return yield* invalid("`open` needs a `url`.");
                return yield* send({ op: "goto", url });
              }
              case "back":
                return yield* send({ op: "back" });
              case "scroll":
                return yield* send({ op: "wheel", down: input.down ?? 5 });
              case "type": {
                if (!input.text) return yield* invalid("`type` needs `text`.");
                if (input.text.length > 5_000) {
                  return yield* invalid("Type at most 5000 characters at a time.");
                }
                if (input.ref !== undefined) yield* send({ op: "focus", ref: input.ref });
                return yield* send({ op: "insert", text: input.text });
              }
              case "key": {
                const key = input.key?.trim();
                if (!key) return yield* invalid("`key` needs a `key`.");
                if (!PRESSES.test(key)) return yield* send({ op: "keys", keys: key });
                const aimed = yield* aim({ focused: true });
                return yield* send({ op: "keys", keys: key, ...marked(aimed) });
              }
              case "click": {
                const target =
                  input.ref !== undefined
                    ? { ref: input.ref }
                    : input.x !== undefined && input.y !== undefined
                      ? { x: input.x, y: input.y }
                      : null;
                if (target === null)
                  return yield* invalid("`click` needs a `ref`, or `x` and `y`.");
                const aimed = yield* aim(target);
                return yield* send({
                  op: "press",
                  x: Math.max(0, aimed.x ?? 0),
                  y: Math.max(0, aimed.y ?? 0),
                  label: aimed.label,
                  ...marked(aimed),
                  ...(input.count === undefined ? {} : { count: input.count }),
                });
              }
            }
          });
          const where = yield* read(Where, yield* run);
          const said = note();
          return { ...where, ...(said ? { text: said } : {}) };
        }),
      ),
    };
  }),
);

export const layerScreenshot = McpToolAccess.toLayer(
  VirtualScreenshotToolkit,
  Effect.gen(function* () {
    const session = yield* makeSession;
    return {
      joca_screen_screenshot: McpToolAccess.readsAsCaller(() =>
        Effect.gen(function* () {
          const { send, note } = yield* session;
          const picture = yield* read(Picture, yield* send({ op: "picture" }));
          const said = note();
          return {
            url: picture.url,
            title: picture.title,
            ...(said ? { note: said } : {}),
            screenshot: {
              mimeType: "image/jpeg" as const,
              data: picture.jpeg,
              width: picture.width,
              height: picture.height,
            },
          };
        }),
      ),
    };
  }),
);

export const layerPeer = McpToolAccess.toLayer(
  VirtualScreenPeerToolkit,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const computer = yield* Effect.serviceOption(JocaVirtual.JocaVirtual);
    const assistants = yield* Effect.serviceOption(JocaAssistentes.JocaAssistentes);
    return {
      // Access is checked below: a link approved to read only drives nothing.
      joca_screen_peer: McpToolAccess.reads((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (scope.thread !== undefined || scope.client?.linked !== true) {
            return yield* fail(
              "capability_denied",
              "joca_screen_peer is only for linked environments.",
            );
          }
          if (scope.client.access === "read-only") {
            return yield* fail("capability_denied", "This link was approved for read-only access.");
          }
          const caller = quemChama(scope);
          if (!caller?.assistantId) {
            return yield* fail("capability_denied", "Only an assistant has a screen of its own.");
          }
          // Null: it lives here, and a chat of its on the linked machine is calling.
          const home = caller.assistantEnvironmentId;
          const screen = screenName(caller.assistantId, home);
          if (input.forget === true) {
            if (home === null) {
              return yield* fail("capability_denied", "Only its own machine deletes an assistant.");
            }
            yield* forgetHere(config.stateDir, screen).pipe(
              Effect.provideService(FileSystem.FileSystem, fs),
              Effect.provideService(Path.Path, path),
            );
            return {};
          }
          if (input.command === undefined) return yield* invalid("Send `command` or `forget`.");
          if (
            home === null &&
            (Option.isNone(assistants) ||
              !(yield* assistants.value.listar.pipe(Effect.orElseSucceed(() => []))).some(
                (one) => one.id === caller.assistantId && one.state === "ready",
              ))
          ) {
            return yield* fail("capability_denied", "This assistant no longer exists.");
          }
          if (Option.isNone(computer)) {
            return yield* fail(
              "provider_unavailable",
              "The assistants' computer is not available.",
            );
          }
          return yield* computer.value
            .drive(screen, input.command)
            .pipe(Effect.mapError(screenFailure));
        }),
      ),
    };
  }),
);
