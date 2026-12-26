import { type AuthSessionId, EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Every `/mcp` client's session, a peer link's included. */
export const MCP_CLIENT_SUBJECT = "mcp-client";

/**
 * Which linked machine a session or pairing code came from, kept in columns the tables already
 * have. A link's own session, and an app signed in through one, say it in their user agent, which
 * otherwise only names an HTTP library. What was paired with a code a link asked for says it at the
 * end of its subject.
 */
const PEER_LINK_USER_AGENT = "t3code-peer-link/1 ";
const VIA = ";via=";
const VIA_ENVIRONMENT = "env:";

const PeerLinkIdentity = Schema.Struct({
  /** Absent on a machine too old to say. */
  environmentId: Schema.optionalKey(EnvironmentId),
  /** The link that asked for the code this one was made with. */
  via: Schema.optionalKey(Schema.String),
  /** An app, not a link: it ends with the link in `via`. */
  app: Schema.optionalKey(Schema.Literal(true)),
});
export type PeerLinkIdentity = typeof PeerLinkIdentity.Type;

const encodeIdentity = Schema.encodeSync(Schema.fromJsonString(PeerLinkIdentity));
const decodeIdentity = Schema.decodeUnknownOption(Schema.fromJsonString(PeerLinkIdentity));

export const peerLinkUserAgent = (identity: PeerLinkIdentity): string =>
  `${PEER_LINK_USER_AGENT}${encodeIdentity(identity)}`;

export const isPeerLinkUserAgent = (userAgent: string | null | undefined): userAgent is string =>
  userAgent?.startsWith(PEER_LINK_USER_AGENT) === true;

/** Only an `/mcp` client's user agent is written here; any other is whatever the client sent. */
export const peerLinkIdentity = (session: {
  readonly subject: string;
  readonly client: { readonly userAgent?: string | undefined };
}): PeerLinkIdentity => {
  const { userAgent } = session.client;
  return session.subject === MCP_CLIENT_SUBJECT && isPeerLinkUserAgent(userAgent)
    ? Option.getOrElse(decodeIdentity(userAgent.slice(PEER_LINK_USER_AGENT.length)), () => ({}))
    : {};
};

export const withVia = (subject: string, via: string | undefined): string =>
  via === undefined ? subject : `${subject}${VIA}${via}`;

export const subjectWithoutVia = (subject: string): string => subject.split(VIA, 1)[0]!;

export const viaOfSubject = (subject: string): string | undefined => {
  const at = subject.indexOf(VIA);
  return at === -1 ? undefined : subject.slice(at + VIA.length);
};

/** The machine when it said which it is, so linking again keeps what it brought in. */
export const viaOfLink = (link: {
  readonly sessionId: AuthSessionId;
  readonly environmentId?: EnvironmentId | undefined;
}): string =>
  link.environmentId === undefined
    ? `session:${link.sessionId}`
    : `${VIA_ENVIRONMENT}${link.environmentId}`;

export const viaEnvironmentId = (via: string | undefined): EnvironmentId | undefined =>
  via?.startsWith(VIA_ENVIRONMENT)
    ? EnvironmentId.make(via.slice(VIA_ENVIRONMENT.length))
    : undefined;
