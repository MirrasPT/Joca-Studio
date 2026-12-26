import { describe, expect, it } from "@effect/vitest";
import { AuthSessionId, EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { Atom, AtomRegistry } from "effect/reactivity";

import { BearerConnectionProfile } from "../connection/catalog.ts";
import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  ConnectionTransientError,
  PrimaryConnectionTarget,
  type SupervisorConnectionState,
} from "../connection/model.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as ConnectionResolver from "../connection/resolver.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import type * as RpcSession from "../rpc/session.ts";
import { createEnvironmentCatalogAtoms } from "./connections.ts";
import { createRemoveEnvironmentCommand } from "./removeEnvironment.ts";

const ENVIRONMENT_ID = EnvironmentId.make("catalog-environment");

const connectionState = (
  overrides: Partial<SupervisorConnectionState>,
): SupervisorConnectionState => ({
  ...AVAILABLE_CONNECTION_STATE,
  desired: true,
  network: "online",
  ...overrides,
});

const makeCatalogHarness = Effect.fn("TestCatalog.makeHarness")(function* () {
  const state = yield* SubscriptionRef.make(
    connectionState({ phase: "connected", attempt: 1, generation: 1 }),
  );
  const session = yield* SubscriptionRef.make(Option.some({} as RpcSession.RpcSession));
  const supervisor = {
    state,
    session,
  } as unknown as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  const followStream: EnvironmentRegistry.EnvironmentRegistry["Service"]["followStream"] = (
    _environmentId,
    stream,
  ) => Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor);
  const registry = EnvironmentRegistry.EnvironmentRegistry.of({
    followStream,
  } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
  const catalog = createEnvironmentCatalogAtoms(
    Atom.runtime(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry)),
  );
  const atom = catalog.sessionGenerationAtom(ENVIRONMENT_ID);
  const atoms = AtomRegistry.make();
  const unmount = atoms.mount(atom);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unmount();
      atoms.dispose();
    }),
  );
  yield* Effect.yieldNow;
  /** Moves the supervisor to `next`, with a new session object when one is established. */
  const generationAfter = (
    next: SupervisorConnectionState,
    nextSession: Option.Option<RpcSession.RpcSession> = Option.none(),
  ) =>
    SubscriptionRef.set(session, nextSession).pipe(
      Effect.andThen(SubscriptionRef.set(state, next)),
      Effect.andThen(Effect.yieldNow),
      Effect.map(() => atoms.get(atom)),
    );
  return { generation: () => atoms.get(atom), generationAfter };
});

const lastFailure = new ConnectionTransientError({ reason: "transport", detail: "Down." });
const newSession = () => Option.some({} as RpcSession.RpcSession);

describe("environment catalog atoms", () => {
  it.effect("changes the session generation only when a new session comes up", () =>
    Effect.gen(function* () {
      const { generation, generationAfter } = yield* makeCatalogHarness();
      const first = generation();
      // A retry reports the generation it is attempting before it is established.
      expect(
        yield* generationAfter(
          connectionState({ phase: "connecting", stage: "opening", generation: 2, lastFailure }),
        ),
      ).toBe(first);
      expect(
        yield* generationAfter(
          connectionState({ phase: "backoff", generation: 1, lastFailure, retryAt: 1 }),
        ),
      ).toBe(first);
      expect(
        yield* generationAfter(
          connectionState({ phase: "connected", attempt: 2, generation: 2 }),
          newSession(),
        ),
      ).not.toBe(first);
    }),
  );
});

describe("removing a machine", () => {
  const here = EnvironmentId.make("here");
  const away = EnvironmentId.make("away");
  const connectionId = "bearer:away:http://192.0.2.10";
  const url = { httpBaseUrl: "http://192.0.2.10/", wsBaseUrl: "ws://192.0.2.10/" };
  const awayTarget = new BearerConnectionTarget({
    environmentId: away,
    label: "Away",
    connectionId,
  });
  const entries = new Map([
    [
      here,
      {
        target: new PrimaryConnectionTarget({
          environmentId: here,
          label: "Here",
          httpBaseUrl: "http://127.0.0.1/",
          wsBaseUrl: "ws://127.0.0.1/",
        }),
        profile: Option.none(),
        enabled: true,
      },
    ],
    [
      away,
      {
        target: awayTarget,
        profile: Option.some(
          new BearerConnectionProfile({ connectionId, environmentId: away, label: "Away", ...url }),
        ),
        enabled: true,
      },
    ],
  ]);
  const down = new ConnectionTransientError({ reason: "endpoint-unavailable", detail: "Off." });

  const another = EnvironmentId.make("other");
  const since = DateTime.makeUnsafe("2026-12-01T10:00:00Z");

  /** Removes "Away" while it answers or not, with these sessions here; null: they do not read. */
  const removing = Effect.fnUntraced(function* (
    answers: boolean,
    listed: ReadonlyArray<{
      readonly label?: string;
      readonly linkedEnvironmentId?: EnvironmentId;
      readonly viaEnvironmentId?: EnvironmentId;
    }> | null,
    alsoKnown: ReadonlyArray<EnvironmentId> = [],
    unreadableIds: ReadonlyArray<string> = [],
  ) {
    const done: Array<string> = [];
    const revoked = new Set<string>();
    const known = new Map([
      ...entries,
      ...alsoKnown.map(
        (environmentId) =>
          [
            environmentId,
            {
              target: new BearerConnectionTarget({ environmentId, label: "Away", connectionId }),
              profile: Option.none(),
              enabled: true,
            },
          ] as const,
      ),
    ]);
    const registry = EnvironmentRegistry.EnvironmentRegistry.of({
      entries: yield* SubscriptionRef.make(known),
      run: () =>
        listed === null
          ? Effect.fail(down)
          : Effect.sync(() => ({
              type: "snapshot",
              payload: {
                pairingLinks: [],
                unreadableIds,
                clientSessions: listed.flatMap(({ label, ...from }, index) =>
                  revoked.has(`link-${index}`)
                    ? []
                    : [
                        {
                          sessionId: AuthSessionId.make(`link-${index}`),
                          client: { label },
                          issuedAt: since,
                          current: false,
                          ...from,
                        },
                      ],
                ),
              },
            })),
      remove: () => Effect.sync(() => void done.push("forget")),
    } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]);
    const resolver = ConnectionResolver.ConnectionResolver.of({
      prepareForUpdate: () =>
        answers
          ? Effect.succeed({
              prepared: {
                environmentId: away,
                label: "Away",
                httpBaseUrl: url.httpBaseUrl,
                socketUrl: url.wsBaseUrl,
                httpAuthorization: { _tag: "Bearer", token: "token" },
                target: awayTarget,
              },
            })
          : Effect.fail(down),
    } as unknown as ConnectionResolver.ConnectionResolver["Service"]);
    const http = HttpClient.make((request, { pathname }) =>
      Effect.sync(() => {
        done.push(`${pathname} ${request.headers["authorization"]}`);
        return HttpClientResponse.fromWeb(request, Response.json({ revoked: true }));
      }),
    );
    const command = createRemoveEnvironmentCommand(
      Atom.runtime(
        Layer.mergeAll(
          Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, registry),
          Layer.succeed(ConnectionResolver.ConnectionResolver, resolver),
          Layer.succeed(HttpClient.HttpClient, http),
        ),
      ),
      {
        unlink: {
          run: (_: unknown, { environmentId, input }: typeof unlinkInput) =>
            Effect.suspend(() => {
              done.push(`unlink ${environmentId} -> ${input.environmentId}`);
              // The machine that is off forgets nothing; this one forgets its side alone.
              if (answers) return Effect.succeed({ removed: true, endedThere: true });
              return environmentId === here
                ? Effect.succeed({ removed: true, endedThere: false })
                : Effect.fail(down);
            }),
        } as never,
        revokeClient: {
          run: (_: unknown, { input }: { input: { sessionId: string } }) =>
            Effect.sync(() => {
              done.push(`revoke ${input.sessionId}`);
              revoked.add(input.sessionId);
              return { revoked: true };
            }),
        } as never,
        revokePairingLink: { run: () => Effect.succeed({ revoked: true }) } as never,
      },
    );
    const atoms = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => atoms.dispose()));
    return { left: yield* command.run(atoms, away), done };
  });
  const unlinkInput = { environmentId: here, input: { environmentId: away } };

  it.effect("ends this app's sign-in and the agents' links both ways before forgetting it", () =>
    Effect.gen(function* () {
      const { left, done } = yield* removing(true, []);
      expect(done).toEqual([
        "unlink here -> away",
        "unlink away -> here",
        "/api/auth/session/end Bearer token",
        "forget",
      ]);
      expect(left).toEqual({ session: false, there: [], here: [] });
    }),
  );

  it.effect("cuts only the sessions that say they are the removed machine's", () =>
    Effect.gen(function* () {
      const own = { label: "T3 Code · Old name", linkedEnvironmentId: away };
      const phone = { label: "Phone · via Away", viaEnvironmentId: away };
      // Replaced by a new computer that took the same name.
      const other = { label: "T3 Code · Away", linkedEnvironmentId: another };
      const off = yield* removing(false, [own, phone, other], [another]);
      expect(off.done.filter((step) => step.startsWith("revoke"))).toEqual([
        "revoke link-0",
        "revoke link-1",
      ]);
      expect(off.done.at(-1)).toBe("forget");
      expect(off.left).toEqual({ session: true, there: ["Here"], here: [] });
    }),
  );

  it.effect(
    "warns by name, and says so even when the removed machine answers that it is done",
    () =>
      Effect.gen(function* () {
        for (const label of ["T3 Code · Away", "T3 Code · Old name", "Phone · via Away"]) {
          const { left, done } = yield* removing(true, [{ label }]);
          expect(done.some((step) => step.startsWith("revoke"))).toBe(false);
          expect(left).toEqual({
            session: false,
            there: [],
            here: [{ label: "Here", sessions: [{ id: "link-0", name: label, since }] }],
          });
        }
        // Made with a code the removed machine asked for: either of the two may hold it.
        const spent = {
          label: "T3 Code · Tower",
          linkedEnvironmentId: another,
          viaEnvironmentId: away,
        };
        const { left, done } = yield* removing(true, [spent], [another]);
        expect(done.some((step) => step.startsWith("revoke"))).toBe(false);
        expect(left.here).toMatchObject([{ sessions: [{ name: "T3 Code · Tower" }] }]);
        // Under its name, but saying it is a computer this app knows by another.
        const lying = { label: "T3 Code · Away", linkedEnvironmentId: here };
        expect((yield* removing(true, [lying])).left.here).toMatchObject([
          { sessions: [{ name: "T3 Code · Away" }] },
        ]);
        // One with no name is not said to be the removed machine's.
        const unnamed = { linkedEnvironmentId: EnvironmentId.make("made-up") };
        expect((yield* removing(true, [unnamed])).left.here[0]?.sessions?.[0]?.name).toBe(
          undefined,
        );
        const broken = yield* removing(true, [], [], ["broken-row"]);
        expect(broken.left.here).toEqual([{ label: "Here", sessions: [], unreadable: 1 }]);
        const unread = yield* removing(true, null);
        expect(unread.left.here).toEqual([{ label: "Here", sessions: null }]);
      }),
  );

  it.effect("warns about links it cannot tie to one computer, without cutting them", () =>
    Effect.gen(function* () {
      const tower = { label: "T3 Code · Tower", linkedEnvironmentId: another };
      // A computer this app knows, linked once: nothing to say about it or what it brought in.
      const phone = { label: "Phone", viaEnvironmentId: another };
      expect((yield* removing(true, [tower, phone], [another])).left.here).toEqual([]);
      for (const listed of [
        [{ ...tower, linkedEnvironmentId: EnvironmentId.make("made-up") }],
        // No computer links to itself.
        [{ ...tower, linkedEnvironmentId: here }],
        [tower, tower],
        // Too old to say which it is, so carrying another computer's name proves nothing.
        [{ label: "T3 Code · Here" }],
      ]) {
        const { left, done } = yield* removing(true, listed, [another]);
        expect(done.some((step) => step.startsWith("revoke"))).toBe(false);
        expect(left.here[0]?.sessions).toHaveLength(listed.length);
      }
    }),
  );

  it.effect("warns about the whole chain that started at the removed machine", () =>
    Effect.gen(function* () {
      const attic = EnvironmentId.make("attic");
      // The furthest first: the order the list comes in must not matter.
      const chain = [
        { label: "Phone", viaEnvironmentId: attic },
        { label: "T3 Code · Attic", linkedEnvironmentId: attic, viaEnvironmentId: another },
        { label: "T3 Code · Tower", linkedEnvironmentId: another, viaEnvironmentId: away },
      ];
      const { left, done } = yield* removing(true, chain, [another, attic]);
      expect(done.some((step) => step.startsWith("revoke"))).toBe(false);
      expect(left.here[0]?.sessions?.map((session) => session.name)).toEqual(
        chain.map((session) => session.label),
      );
    }),
  );
});
