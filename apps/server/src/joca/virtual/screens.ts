// Joca Studio — which machine shows an assistant's screen: the one it lives on, else another linked
// one. A screen stays where it was opened. The person's own computer is never used instead.
import {
  AssistantId,
  type EnvironmentId,
  JocaVirtualCommand,
  JocaVirtualError,
  OrchestratorMcpFailure,
  ThreadId,
} from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Names the screen of another machine's assistant.
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as PeerLinks from "../../peer/PeerLinks.ts";
import * as PeerMcpClient from "../../peer/PeerMcpClient.ts";
import * as JocaAvisos from "../assistente/rotinas/avisos/JocaAvisos.ts";
import { fonteDeLogins } from "../cofre/ligacoes.ts";
import { PROCURAR } from "../cofre/navegador/preencherLogin.ts";
import { registarSegredos } from "../cofre/navegador/redigir.ts";
import { forgetLinkedFolder } from "./forget.ts";
import * as JocaVirtual from "./JocaVirtual.ts";

export const JOCA_SCREEN_PEER_TOOL = "joca_screen_peer";

/** What a linked machine asks of the one that shows the screen. Whose it is comes from the link. */
export const JocaScreenPeerInput = Schema.Struct({
  command: Schema.optional(JocaVirtualCommand),
  /** The assistant was deleted: erase its screen, with what it is signed in to. */
  forget: Schema.optional(Schema.Boolean),
});
export const JocaScreenPeerSuccess = Schema.Struct({
  result: Schema.optional(Schema.Unknown),
  handedBack: Schema.optional(Schema.Boolean),
});

/** The name of a screen on a machine the assistant does not live on. */
export const screenName = (assistantId: AssistantId, home: EnvironmentId | null): AssistantId =>
  home === null
    ? assistantId
    : AssistantId.make(
        `remote_${NodeCrypto.createHash("sha256").update(home).digest("hex").slice(0, 8)}_${assistantId}`,
      );

/** Why this machine cannot show a screen now: another one may. */
const ELSEWHERE: ReadonlySet<JocaVirtualError["reason"]> = new Set([
  "unavailable",
  "notInstalled",
  "busy",
  "lowMemory",
]);

/** A computer's refusal as a tool answers it, to a chat here or to a linked machine. */
export const screenFailure = (error: JocaVirtualError) =>
  new OrchestratorMcpFailure({
    code: ELSEWHERE.has(error.reason)
      ? "provider_unavailable"
      : error.reason === "personInControl"
        ? "capability_denied"
        : "orchestration_error",
    // What the screen itself said, such as that the page changed.
    message:
      error.reason === "failed" && error.detail
        ? error.detail.replace(/^(?:\w*Error:? )+/, "")
        : error.message,
  });

/** Refusals about the person, not the machine: no other machine is tried. */
const ABOUT_THE_PERSON: ReadonlySet<string> = new Set([
  JocaVirtual.USED_BY_THE_PERSON,
  new JocaVirtualError({ reason: "personInControl" }).message,
]);

/** Running these on a second machine, after the first did not answer, does nothing twice. */
const SAFE_TO_REPEAT: ReadonlySet<JocaVirtualCommand["op"]> = new Set([
  "look",
  "picture",
  "aim",
  "focus",
  "goto",
  "back",
  "wheel",
]);

const SignInPage = Schema.Struct({ origin: Schema.String, document: Schema.String });
const SignedIn = Schema.Struct({ done: Schema.String });
const decodeSignInPage = Schema.decodeUnknownEffect(SignInPage);
const decodeSignedIn = Schema.decodeUnknownEffect(SignedIn);

/** Why the vault typed nothing, in words for the assistant. */
const NOT_TYPED = {
  noPage: "Open the sign-in page on your screen first (joca_screen_act open), then ask again.",
  elsewhere:
    "Your screen is shown by another machine, where the vault does not type. Ask the user to take control of your screen and sign in.",
  clear: "The vault types only on https pages that send the form over https. Nothing was typed.",
  field: "No password field is on this page. Open the sign-in form first.",
  origin: "The page changed: look again. Nothing was typed.",
  unavailable:
    "The vault is not available, so nothing was typed. Ask the user to take control of your screen and sign in.",
  noLogin:
    "The user has no saved login for this site. Ask them to take control of your screen and sign in.",
} as const;

export type SignIn =
  | { readonly filled: true }
  | {
      readonly filled: false;
      readonly reason: string;
      /** The vault's machine did not answer. */
      readonly vaultAway?: boolean;
    };

export interface ScreenOwner {
  readonly assistantId: AssistantId;
  /** The machine it lives on; null: this one. */
  readonly home: EnvironmentId | null;
  /** This machine. */
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
}

type Place = "here" | EnvironmentId;

export class AssistantScreens extends Context.Service<
  AssistantScreens,
  {
    /** `moved`: the screen is on another machine than the last command's. */
    readonly run: (
      owner: ScreenOwner,
      command: JocaVirtualCommand,
    ) => Effect.Effect<
      { readonly result: unknown; readonly handedBack: boolean; readonly moved: boolean },
      OrchestratorMcpFailure
    >;
    /**
     * Types the vault's login for the site open on the screen. Only on a screen this machine shows,
     * so that the password never crosses to another. `username` picks one of several. `refusal` is
     * asked once the site is known, before the vault is read: null lets the login be typed.
     */
    readonly signIn: (
      owner: ScreenOwner,
      username: string | undefined,
      refusal: (origin: string) => Effect.Effect<string | null>,
    ) => Effect.Effect<SignIn>;
  }
>()("t3/joca/virtual/screens/AssistantScreens") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const computer = yield* Effect.serviceOption(JocaVirtual.JocaVirtual);
  const links = yield* Effect.serviceOption(PeerLinks.PeerLinks);
  const peers = yield* Effect.serviceOption(PeerMcpClient.PeerMcpClient);
  const environment = yield* Effect.serviceOption(ServerEnvironment.ServerEnvironment);
  const avisos = yield* Effect.serviceOption(JocaAvisos.JocaAvisos);
  const places = new Map<AssistantId, Place>();

  const linked = Effect.suspend(() =>
    Option.isNone(links) || Option.isNone(peers)
      ? Effect.succeed<ReadonlyArray<EnvironmentId>>([])
      : links.value.names.pipe(
          Effect.map((all) => all.map((link) => link.environmentId)),
          Effect.orElseSucceed((): ReadonlyArray<EnvironmentId> => []),
        ),
  );

  const call = (
    environmentId: EnvironmentId,
    owner: ScreenOwner,
    input: typeof JocaScreenPeerInput.Type,
  ) =>
    Option.isNone(peers)
      ? Effect.fail(
          new OrchestratorMcpFailure({
            code: "provider_unavailable",
            message: "Linked machines are not available here.",
          }),
        )
      : peers.value.call({
          environmentId,
          tool: JOCA_SCREEN_PEER_TOOL,
          arguments: input,
          // The other machine decides by the link's own access; nothing here raises it.
          limits: { runtimeMode: "approval-required", interactionMode: "default" },
          sender: {
            environmentId: owner.environmentId,
            threadId: owner.threadId,
            title: owner.title,
          },
          senderAssistant: {
            id: owner.assistantId,
            environmentId: owner.home ?? owner.environmentId,
          },
          success: JocaScreenPeerSuccess,
        });

  const on = (place: Place, owner: ScreenOwner, command: JocaVirtualCommand) =>
    place === "here"
      ? Option.isNone(computer)
        ? Effect.fail(
            new OrchestratorMcpFailure({
              code: "provider_unavailable",
              message: "The assistants' computer is not available here.",
            }),
          )
        : computer.value
            .drive(screenName(owner.assistantId, owner.home), command)
            .pipe(Effect.mapError(screenFailure))
      : call(place, owner, { command }).pipe(
          Effect.map((answer) => ({
            result: answer.result,
            handedBack: answer.handedBack === true,
          })),
        );

  // Once an hour for each assistant, however many times it tries.
  const warn = Effect.fn("AssistantScreens.warn")(
    function* (owner: ScreenOwner) {
      if (Option.isNone(avisos)) return;
      const hour = Math.floor((yield* Clock.currentTimeMillis) / 3_600_000);
      yield* avisos.value.criar({
        chave: `virtual-screen:${owner.assistantId}:${hour}`,
        kind: "needsYou",
        title: "Um assistente não conseguiu abrir o ecrã dele",
        body: "Nenhuma máquina ligada pode mostrar o ecrã virtual agora. Vê em Definições, em «Computador dos assistentes», se está montado e se há memória livre.",
        urgent: false,
        source: { type: "system" },
        target: { environmentId: null, threadId: owner.threadId },
        assistantId: owner.assistantId,
      });
    },
    (effect) =>
      Effect.catchCause(effect, (cause) =>
        Effect.logWarning("Could not warn about an assistant's screen", cause),
      ),
  );

  const run = Effect.fn("AssistantScreens.run")(function* (
    owner: ScreenOwner,
    command: JocaVirtualCommand,
  ) {
    const screen = screenName(owner.assistantId, owner.home);
    const before = places.get(screen);
    if (before !== undefined) {
      const done = yield* on(before, owner, command).pipe(Effect.result);
      if (Result.isSuccess(done)) return { ...done.success, moved: false };
      if (done.failure.code !== "provider_unavailable") return yield* done.failure;
      places.delete(screen);
    }
    const others = yield* linked;
    const home = owner.home !== null && others.includes(owner.home) ? owner.home : null;
    const order: ReadonlyArray<Place> = [
      ...(home === null ? [] : [home]),
      "here",
      ...others.filter((other) => other !== home),
    ];
    const reasons: Array<string> = [];
    for (const place of order) {
      if (place === before) continue;
      const done = yield* on(place, owner, command).pipe(Effect.result);
      if (Result.isSuccess(done)) {
        places.set(screen, place);
        return { ...done.success, moved: before !== undefined };
      }
      const { code, message } = done.failure;
      // This machine always answers, so any other failure here, like a page that does not load,
      // is the answer. A linked one that failed may not have run it: only what is safe to repeat.
      if (
        ABOUT_THE_PERSON.has(message) ||
        (code !== "provider_unavailable" && (place === "here" || !SAFE_TO_REPEAT.has(command.op)))
      ) {
        return yield* done.failure;
      }
      reasons.push(message);
    }
    yield* warn(owner);
    return yield* new OrchestratorMcpFailure({
      code: "provider_unavailable",
      message: `No machine can show your screen now. ${[...new Set(reasons)].join(" ")} The user was told. Try again later. Do not use the user's own computer for this instead.`,
    });
  });

  const signIn = Effect.fn("AssistantScreens.signIn")(
    function* (
      owner: ScreenOwner,
      username: string | undefined,
      refusal: (origin: string) => Effect.Effect<string | null>,
    ) {
      const no = (reason: string) => ({ filled: false as const, reason });
      const screen = screenName(owner.assistantId, owner.home);
      const place = places.get(screen);
      if (place === undefined) return no(NOT_TYPED.noPage);
      if (place !== "here" || Option.isNone(computer)) return no(NOT_TYPED.elsewhere);
      const { drive } = computer.value;
      // The site is read from the screen's browser, never taken from the assistant.
      const page = yield* drive(screen, { op: "signin-page" }).pipe(
        Effect.flatMap((done) => decodeSignInPage(done.result)),
      );
      if (!page.origin.startsWith("https://")) return no(NOT_TYPED.clear);
      // The same origin goes to the browser below, which types nothing if it is no longer there.
      const refused = yield* refusal(page.origin);
      if (refused !== null) return no(refused);
      const source = fonteDeLogins();
      const login = source
        ? yield* Effect.promise(() =>
            source({ origin: page.origin, ...(username === undefined ? {} : { username }) }),
          )
        : ({ ok: false, reason: "unavailable" } as const);
      if (!login.ok) {
        if (login.reason === "ambiguous") {
          return no(
            `Several logins are saved for this site. Pass \`item\` with the username: ${(login.usernames ?? []).join(", ")}.`,
          );
        }
        return {
          ...no(NOT_TYPED[login.reason]),
          vaultAway: login.reason === "unavailable",
        } satisfies SignIn;
      }
      // Before it is written: from here on it is hidden from whatever an agent reads.
      const now = yield* Clock.currentTimeMillis;
      registarSegredos([login.entrada.password], now, undefined, false, [page.origin]);
      const written = yield* drive(screen, {
        op: "signin",
        origin: page.origin,
        document: page.document,
        username: login.entrada.username,
        password: login.entrada.password,
        search: PROCURAR,
      }).pipe(Effect.flatMap((done) => decodeSignedIn(done.result)));
      if (written.done === "filled") return { filled: true } satisfies SignIn;
      return no(
        written.done === "clear" || written.done === "field"
          ? NOT_TYPED[written.done]
          : NOT_TYPED.origin,
      );
    },
    Effect.catch((error) =>
      Effect.succeed<SignIn>({
        filled: false,
        reason:
          error._tag === "JocaVirtualError"
            ? screenFailure(error).message
            : "The screen answered in an unexpected way. Nothing was typed.",
      }),
    ),
  );

  // Tells every linked machine about deleted assistants, until each one has heard.
  const forgetThere = Effect.gen(function* () {
    const folder = forgetLinkedFolder(path, config.stateDir);
    const waiting = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
    if (waiting.length === 0 || Option.isNone(environment)) return;
    const environmentId = yield* environment.value.getEnvironmentId;
    const others = yield* linked;
    for (const name of waiting) {
      const owner: ScreenOwner = {
        assistantId: AssistantId.make(name),
        home: null,
        environmentId,
        threadId: ThreadId.make("joca-screen-forget"),
        title: "Deleted assistant",
      };
      const heard = yield* Effect.forEach(others, (other) =>
        call(other, owner, { forget: true }).pipe(
          Effect.as(true),
          // A machine without this tool has no screens to erase.
          Effect.catch((error) => Effect.succeed(error.code === "invalid_request")),
        ),
      );
      if (heard.every(Boolean)) yield* fs.remove(path.join(folder, name)).pipe(Effect.ignore);
    }
  });
  yield* Effect.sleep("5 minutes").pipe(
    Effect.andThen(forgetThere),
    Effect.catchCause((cause) => Effect.logWarning("Erasing linked screens failed", cause)),
    Effect.forever,
    Effect.forkScoped,
  );

  return AssistantScreens.of({ run, signIn });
});

export const layer = Layer.effect(AssistantScreens, make);
