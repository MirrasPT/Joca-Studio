/**
 * What each request was about, kept on disk: the same request made again, even after a restart, sends
 * the same commits or nothing. What this app sent of each branch, and what the owner agreed to once.
 */
import { JocaGithubError } from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous sha256 in a pure function.
import * as NodeCrypto from "node:crypto";

import * as ServerConfig from "../../config.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The threads, folders and addresses a record is about stay out of the file. */
const hash = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

const Request = Schema.Struct({
  key: Schema.String,
  versions: Schema.Array(Schema.String),
  /** Null while its end is not known. */
  detail: Schema.NullOr(Schema.String),
  at: Schema.Number,
});
const Sent = Schema.Struct({
  key: Schema.String,
  version: Schema.String,
  /** The branch was not there before this app sent it. */
  created: Schema.Boolean,
  at: Schema.Number,
});
const Agreed = Schema.Struct({ key: Schema.String, at: Schema.Number });

const unavailable = (name: string) => () =>
  new JocaGithubError({
    detail: `This machine could not read or save its record of GitHub requests (${name}), so this was not started here.`,
  });

const makeFile = Effect.fnUntraced(function* <
  A extends { readonly key: string; readonly at: number },
>(
  name: string,
  schema: Schema.Codec<A>,
  keeps: {
    readonly most: number;
    readonly forMs: number;
    /** Losing it only means asking more, so a damaged one is put aside and another begun. */
    readonly replaceable?: boolean;
  },
) {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const filePath = path.join(stateDir, name);
  const file = Schema.fromJsonString(Schema.Array(schema));
  const decode = Schema.decodeEffect(file);
  const encode = Schema.encodeEffect(file);
  const lock = yield* Semaphore.make(1);

  const none: ReadonlyArray<A> = [];
  // Unreadable is not empty: taking it for empty would send again what already went.
  const read = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(filePath))) return none;
    const now = yield* Clock.currentTimeMillis;
    const all = yield* decode(yield* fileSystem.readFileString(filePath));
    return all.filter(({ at }) => now - at < keeps.forMs);
  });
  const putAside = Effect.gen(function* () {
    const aside = `${filePath}.damaged-${yield* Clock.currentTimeMillis}`;
    yield* fileSystem.rename(filePath, aside);
    yield* Effect.logWarning("A damaged GitHub record was put aside and another begun", { aside });
    return none;
  });

  return {
    find: (key: string) =>
      read.pipe(
        Effect.map((all) => all.find((entry) => entry.key === key) ?? null),
        Effect.mapError(unavailable(name)),
      ),
    keep: Effect.fn("JocaGithub.keepRecord")(
      function* (key: string, make: (at: number, before: A | undefined) => A) {
        const all = yield* read.pipe(
          Effect.catchTags({
            SchemaError: Effect.fnUntraced(function* (error) {
              return yield* keeps.replaceable === true ? putAside : Effect.fail(error);
            }),
          }),
        );
        const entry = make(
          yield* Clock.currentTimeMillis,
          all.find((other) => other.key === key),
        );
        const contents = yield* encode(
          [...all.filter((other) => other.key !== key), entry].slice(-keeps.most),
        );
        yield* writeFileStringAtomically({ filePath, contents }).pipe(Effect.provide(context));
      },
      Effect.mapError(unavailable(name)),
      lock.withPermits(1),
    ),
  };
});

export const makePedidos = Effect.gen(function* () {
  const requests = yield* makeFile("joca-github-requests.json", Request, {
    most: 200,
    forMs: 7 * DAY_MS,
  });
  const replaceable = { most: 2000, forMs: 365 * DAY_MS, replaceable: true };
  const sent = yield* makeFile("joca-github-sent.json", Sent, replaceable);
  // A yes about a remote that could not be read is not for ever: the remote may be fixed.
  const agreed = yield* makeFile("joca-github-agreed.json", Agreed, {
    ...replaceable,
    forMs: 30 * DAY_MS,
  });
  const branchKey = (repository: string, branch: string) => hash(`${repository}\n${branch}`);
  const chatKey = (threadId: string, repository: string, branch: string) =>
    hash(`${threadId}\n${repository}\n${branch}`);

  return {
    /** The record of one request, by everything that makes it that one. */
    request: (parts: ReadonlyArray<string>) => {
      const key = hash(parts.join("\n"));
      return {
        find: requests.find(key),
        keep: (versions: ReadonlyArray<string>, detail: string | null) =>
          requests.keep(key, (at) => ({ key, versions, detail, at })),
      };
    },
    /** What this app last sent of a branch; null when it sent nothing, or its record is unreadable. */
    lastSent: (repository: string, branch: string) =>
      sent.find(branchKey(repository, branch)).pipe(Effect.orElseSucceed(() => null)),
    /** Never fails: by now it was sent, and all a lost record costs is one more question. */
    keepSent: Effect.fn("JocaGithub.keepSent")(
      function* (repository: string, branch: string, version: string, created: boolean) {
        const key = branchKey(repository, branch);
        yield* sent.keep(key, (at, before) => ({
          key,
          version,
          created: created || before?.created === true,
          at,
        }));
      },
      Effect.catch((error) => Effect.logWarning(error.detail)),
    ),
    /** Whether the owner already said yes, in this chat, to sending to a branch without its pull requests read. */
    agreedUnread: (threadId: string, repository: string, branch: string) =>
      agreed.find(chatKey(threadId, repository, branch)).pipe(
        Effect.map((entry) => entry !== null),
        Effect.orElseSucceed(() => false),
      ),
    /** Never fails: a lost yes is only asked for again. */
    keepAgreedUnread: Effect.fn("JocaGithub.keepAgreedUnread")(
      function* (threadId: string, repository: string, branch: string) {
        const key = chatKey(threadId, repository, branch);
        yield* agreed.keep(key, (at) => ({ key, at }));
      },
      Effect.catch((error) => Effect.logWarning(error.detail)),
    ),
  };
});
export type Pedidos = Effect.Success<typeof makePedidos>;
