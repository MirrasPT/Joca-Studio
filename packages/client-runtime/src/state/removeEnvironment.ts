import {
  type AuthAccessSnapshot,
  type AuthClientSession,
  type EnvironmentId,
  WS_METHODS,
} from "@t3tools/contracts";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { HttpClient } from "effect/http";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { type Atom, type AtomRegistry } from "effect/reactivity";

import * as Dpop from "../authorization/dpop.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import type { ConnectionCatalogEntry, ConnectionRoute } from "../connection/catalog.ts";
import { isHostCredentialRefusal } from "../connection/errors.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as ConnectionResolver from "../connection/resolver.ts";
import { credentialConnectionId, routeEntry, usableRoutes } from "../connection/routes.ts";
import { subscribe } from "../rpc/client.ts";
import type { createAuthEnvironmentAtoms } from "./auth.ts";
import { executeAuthenticatedEnvironmentHttpRequest } from "./environmentHttpAuth.ts";
import type { createPeerLinkEnvironmentAtoms } from "./peerLinks.ts";
import { createAtomCommandScheduler, createRuntimeCommand } from "./runtime.ts";

/** As the server's `LINK_CLIENT_NAME_PREFIX`: what a linked machine's session is called. */
const LINK_SESSION_PREFIX = "T3 Code · ";
/** As the server names what it paired for a client of a linked machine. */
const VIA_LINK = " · via ";
const END_SESSION_TIMEOUT_MS = 8_000;
// Two reads of the list, with the revocations in between.
const END_ACCESS_TIMEOUT_MS = 3 * END_SESSION_TIMEOUT_MS;
// The server asks the other machine to end the link, which takes up to two of its own waits.
const UNLINK_TIMEOUT_MS = 30_000;

/** What may still work after a removal, because one of the machines did not confirm. */
export interface EnvironmentAccessLeft {
  /** This app is still signed in on the removed machine. */
  readonly session: boolean;
  /** Computers here whose agents are still signed in on the removed machine, by name. */
  readonly there: ReadonlyArray<string>;
  /** Computers here that may still let the removed machine in. */
  readonly here: ReadonlyArray<{
    readonly label: string;
    /** The sign-ins that may be its own; null when the list could not be read. */
    readonly sessions: ReadonlyArray<AccessLeftHere> | null;
    /** How many more sign-ins there cannot be read, so nobody knows whose they are. */
    readonly unreadable?: number;
  }>;
}

export interface AccessLeftHere {
  readonly id: string;
  /** As Sharing & access lists it. */
  readonly name: string | undefined;
  readonly since: DateTime.Utc;
}

export const accessIsLeft = (left: EnvironmentAccessLeft): boolean =>
  left.session || left.there.length > 0 || left.here.length > 0;

interface RemovedMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** The other computers this app knows. */
  readonly others: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>;
}

const isLinkSession = ({ client }: AuthClientSession) =>
  client.label?.startsWith(LINK_SESSION_PREFIX) === true;

/**
 * Its own link, or what was paired through it. Another machine's link made with a code it asked for
 * is left out: the code may have been spent by either, so the person decides.
 */
const certainlyFrom = (session: AuthClientSession, environmentId: EnvironmentId) =>
  session.linkedEnvironmentId === environmentId ||
  (session.viaEnvironmentId === environmentId && !isLinkSession(session));

/**
 * What may still let the removed machine in. Names and doubts only ever warn: two machines can
 * share a name, and a machine says itself which one it is.
 */
function accessLeftHere(
  access: AuthAccessSnapshot,
  removed: RemovedMachine,
  hereId: EnvironmentId,
) {
  const linkedIds = access.clientSessions.flatMap(
    ({ linkedEnvironmentId }) => linkedEnvironmentId ?? [],
  );
  // Said to be this computer, one the app doesn't know, or one two links claim.
  const isDoubtful = (environmentId: EnvironmentId) =>
    environmentId === hereId ||
    !removed.others.some((other) => other.environmentId === environmentId) ||
    linkedIds.indexOf(environmentId) !== linkedIds.lastIndexOf(environmentId);
  const mayBeItsName = (name: string, environmentId: EnvironmentId | undefined) =>
    environmentId === undefined
      ? // Renamed since: a name no computer here has may be its old one.
        name === removed.label || !removed.others.some((other) => other.label === name)
      : // It says which it is itself, so that only counts under the name this app knows it by.
        name === removed.label &&
        !removed.others.some(
          (other) => other.environmentId === environmentId && other.label === name,
        );
  const mayBeIts = (label: string | undefined, linked?: EnvironmentId, via?: EnvironmentId) => {
    if (linked === removed.environmentId || via === removed.environmentId) return true;
    if (linked !== undefined && isDoubtful(linked)) return true;
    if (label === undefined) return false;
    if (label.startsWith(LINK_SESSION_PREFIX)) {
      // A link too old to say which machine it is may be any, whatever it is called.
      return linked === undefined || mayBeItsName(label.slice(LINK_SESSION_PREFIX.length), linked);
    }
    const at = label.lastIndexOf(VIA_LINK);
    return at !== -1 && mayBeItsName(label.slice(at + VIA_LINK.length), via);
  };
  const listed = [
    ...access.clientSessions
      .filter(({ current }) => !current)
      .map(({ sessionId, client, issuedAt, linkedEnvironmentId, viaEnvironmentId }) => ({
        id: sessionId,
        label: client.label,
        since: issuedAt,
        linked: linkedEnvironmentId,
        via: viaEnvironmentId,
      })),
    ...access.pairingLinks.map(({ id, label, createdAt, viaEnvironmentId }) => ({
      id,
      label,
      since: createdAt,
      linked: undefined,
      via: viaEnvironmentId,
    })),
  ];
  const left = new Set(listed.filter(({ label, linked, via }) => mayBeIts(label, linked, via)));
  // What came in through a listed link is listed too; a Set also visits what is added meanwhile.
  for (const { linked } of left) {
    if (linked === undefined) continue;
    for (const next of listed) if (next.via === linked) left.add(next);
  }
  return {
    sessions: listed
      .filter((entry) => left.has(entry))
      .map(({ id, label, since }): AccessLeftHere => ({ id, name: label, since })),
    unreadable: access.unreadableIds?.length ?? 0,
  };
}

const settled = <A, E, R>(effect: Effect.Effect<A, E, R>, timeoutMs: number) =>
  effect.pipe(Effect.timeout(timeoutMs), Effect.option);

/** Routes that share a sign-in are one session there; any of them can end it. */
const routesBySession = (entry: ConnectionCatalogEntry) => {
  const sessions = new Map<string, Array<ConnectionRoute>>();
  for (const route of usableRoutes(entry)) {
    const key =
      "connectionId" in route.target
        ? credentialConnectionId(route.target.connectionId)
        : route.target._tag;
    sessions.set(key, [...(sessions.get(key) ?? []), route]);
  }
  return [...sessions.values()];
};

const endSession = Effect.fnUntraced(function* (entry: ConnectionCatalogEntry) {
  const resolver = yield* ConnectionResolver.ConnectionResolver;
  // Resolving checks that the address still answers as this machine before it sends the sign-in.
  const prepared = yield* resolver.prepareForUpdate(entry).pipe(
    Effect.asSome,
    Effect.catchIf(isHostCredentialRefusal, () => Effect.succeedNone),
  );
  // The machine already refuses this sign-in, so there is nothing left to end.
  if (Option.isNone(prepared)) return;
  yield* executeAuthenticatedEnvironmentHttpRequest({
    prepared: prepared.value.prepared,
    signer: yield* Effect.serviceOption(Dpop.DpopSigner),
    remoteAuthorization: yield* Effect.serviceOption(
      RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization,
    ),
    group: "auth",
    method: "POST",
    url: (urls) => urls.endSession(),
    timeoutMs: END_SESSION_TIMEOUT_MS,
    request: ({ client, headers }) => client.endSession({ headers }),
  });
});

/**
 * Removes a machine from this app and ends the access that came with it: this app's sign-in
 * there, and the agents' links between it and the computer this app runs on, both ways. A machine
 * that does not answer is removed all the same, and what it may still accept is returned.
 */
export function createRemoveEnvironmentCommand<R, E>(
  runtime: Atom.AtomRuntime<
    | EnvironmentRegistry.EnvironmentRegistry
    | ConnectionResolver.ConnectionResolver
    | HttpClient.HttpClient
    | R,
    E
  >,
  commands: {
    readonly unlink: ReturnType<typeof createPeerLinkEnvironmentAtoms<R, E>>["unlink"];
    readonly revokeClient: ReturnType<typeof createAuthEnvironmentAtoms<R, E>>["revokeClient"];
    readonly revokePairingLink: ReturnType<
      typeof createAuthEnvironmentAtoms<R, E>
    >["revokePairingLink"];
  },
) {
  const readAccess = Effect.fnUntraced(function* (hereId: EnvironmentId) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const snapshot = yield* registry.run(
      hereId,
      subscribe(WS_METHODS.subscribeAuthAccess, {}).pipe(
        Stream.filter((event) => event.type === "snapshot"),
        Stream.runHead,
        Effect.flatMap(Effect.fromOption),
      ),
    );
    return snapshot.payload;
  });

  /**
   * Ends on `hereId` what is certainly the removed machine's, then reads the list again and
   * answers what may still be: its own answer is never what says that nothing is left.
   */
  const endAccessHere = Effect.fnUntraced(function* (
    atoms: AtomRegistry.AtomRegistry,
    hereId: EnvironmentId,
    removed: RemovedMachine,
  ) {
    const access = yield* readAccess(hereId);
    const sessions = access.clientSessions.filter(
      (session) => !session.current && certainlyFrom(session, removed.environmentId),
    );
    const codes = access.pairingLinks.filter(
      (code) => code.viaEnvironmentId === removed.environmentId,
    );
    if (sessions.length + codes.length === 0) return accessLeftHere(access, removed, hereId);
    yield* Effect.forEach(
      [
        ...sessions.map(({ sessionId }) =>
          commands.revokeClient.run(atoms, { environmentId: hereId, input: { sessionId } }),
        ),
        ...codes.map(({ id }) =>
          commands.revokePairingLink.run(atoms, { environmentId: hereId, input: { id } }),
        ),
      ],
      (revoke) => settled(revoke, END_SESSION_TIMEOUT_MS),
      { concurrency: "unbounded", discard: true },
    );
    return accessLeftHere(yield* readAccess(hereId), removed, hereId);
  });

  return createRuntimeCommand(runtime, {
    label: "environment-catalog:remove-with-access",
    scheduler: createAtomCommandScheduler(),
    concurrency: { mode: "singleFlight", key: (environmentId: EnvironmentId) => environmentId },
    execute: Effect.fn("clientRuntime.state.removeEnvironment")(function* (
      environmentId: EnvironmentId,
      atoms,
    ) {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      const entries = yield* SubscriptionRef.get(registry.entries);
      const entry = entries.get(environmentId);
      if (entry === undefined) {
        return yield* new EnvironmentRegistry.EnvironmentNotRegisteredError({ environmentId });
      }
      const here = [...entries.values()].filter(
        ({ target }) => target._tag === "PrimaryConnectionTarget",
      );
      const links = yield* Effect.forEach(
        here,
        Effect.fnUntraced(function* ({ target }) {
          const unlink = (from: EnvironmentId, to: EnvironmentId) =>
            settled(
              commands.unlink.run(atoms, { environmentId: from, input: { environmentId: to } }),
              UNLINK_TIMEOUT_MS,
            ).pipe(
              Effect.map((answer) =>
                Option.exists(answer, (link) => !link.removed || link.endedThere === true),
              ),
            );
          const [there] = yield* Effect.all(
            [
              unlink(target.environmentId, environmentId),
              unlink(environmentId, target.environmentId),
            ],
            { concurrency: "unbounded" },
          );
          const left = yield* settled(
            endAccessHere(atoms, target.environmentId, {
              environmentId,
              label: entry.target.label,
              others: [...entries.values()].flatMap((other) =>
                other === entry
                  ? []
                  : [{ environmentId: other.target.environmentId, label: other.target.label }],
              ),
            }),
            END_ACCESS_TIMEOUT_MS,
          );
          return { label: target.label, there, here: Option.getOrNull(left) };
        }),
        { concurrency: "unbounded" },
      );
      // Last: ending the links there needed this sign-in.
      const sessions = yield* Effect.forEach(
        routesBySession(entry),
        (routes) =>
          settled(
            Effect.firstSuccessOf(routes.map((route) => endSession(routeEntry(entry, route)))),
            END_SESSION_TIMEOUT_MS,
          ),
        { concurrency: "unbounded" },
      );
      yield* registry.remove(environmentId);
      return {
        session: sessions.some(Option.isNone),
        there: links.flatMap(({ label, there }) => (there ? [] : [label])),
        here: links.flatMap(({ label, here }): EnvironmentAccessLeft["here"] => {
          if (here === null) return [{ label, sessions: null }];
          if (here.unreadable > 0) return [{ label, ...here }];
          return here.sessions.length === 0 ? [] : [{ label, sessions: here.sessions }];
        }),
      } satisfies EnvironmentAccessLeft;
    }),
  });
}
