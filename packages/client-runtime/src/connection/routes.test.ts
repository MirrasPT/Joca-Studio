import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { mSource } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  BearerConnectionProfile,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "./catalog.ts";
import { pullRequestRoutingConnectionKey } from "./pullRequestRoutingPermissions.ts";
import { BearerConnectionTarget, RelayConnectionTarget } from "./model.ts";
import {
  connectionRouteId,
  connectionRouteLabelText,
  credentialConnectionId,
  insertRoute,
  entryWithRoutes,
  mergeLearnedRoutes,
  isDirectUploadConnection,
  routeKeepsItsHost,
  routesAfterRemoving,
  sendsTokenInClear,
  upsertRoute,
  usableRoutes,
} from "./routes.ts";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");

function direct(id: string, httpBaseUrl: string): ConnectionRoute {
  return {
    target: new BearerConnectionTarget({
      environmentId: ENVIRONMENT_ID,
      label: "Desk",
      connectionId: id,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: id,
        environmentId: ENVIRONMENT_ID,
        label: "Desk",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
      }),
    ),
  };
}

const RELAY: ConnectionRoute = {
  target: new RelayConnectionTarget({ environmentId: ENVIRONMENT_ID, label: "Desk" }),
  profile: Option.none(),
};
const LAN = direct("lan", "http://192.168.1.10:3773/");
const TAILNET = direct("tailnet", "https://desk.tail1234.ts.net/");
const PUBLIC = direct("public", "https://desk.example.com/");

function learned(id: string, httpBaseUrl: string): ConnectionRoute {
  const route = direct(id, httpBaseUrl);
  const profile = Option.getOrThrow(route.profile) as BearerConnectionProfile;
  return {
    target: route.target,
    profile: Option.some(new BearerConnectionProfile({ ...profile, learned: true })),
  };
}

describe("connection routes", () => {
  it("knows which addresses reach the same machine on every network", () => {
    const tailnetIp = direct("ts-ip", "http://100.101.102.103:3773/");
    const profile = Option.getOrThrow(tailnetIp.profile) as BearerConnectionProfile;
    const marked = {
      target: tailnetIp.target,
      profile: Option.some(new BearerConnectionProfile({ ...profile, network: "tailscale" })),
    };
    expect(routeKeepsItsHost(PUBLIC)).toBe(true);
    expect(routeKeepsItsHost(direct("ts-tls", "https://desk.tail1234.ts.net/"))).toBe(true);
    expect(routeKeepsItsHost(direct("lo", "http://127.0.0.1:3773/"))).toBe(true);
    // With Tailscale down, a plain http tailnet address can reach another host:
    // carrier networks use 100.64.0.0/10 too, and nothing proves who answers.
    expect(routeKeepsItsHost(direct("ts", "http://desk.tail1234.ts.net:3773/"))).toBe(false);
    expect(routeKeepsItsHost(marked)).toBe(false);
    expect(routeKeepsItsHost(tailnetIp)).toBe(false);
    expect(routeKeepsItsHost(LAN)).toBe(false);
    expect(routeKeepsItsHost(direct("http", "http://desk.example.com/"))).toBe(false);
    expect(routeKeepsItsHost(RELAY)).toBe(false);
  });

  it("takes large uploads on direct loopback, LAN and Tailscale routes", () => {
    const connection = (route: ConnectionRoute, httpBaseUrl: string) => ({
      target: route.target,
      httpBaseUrl,
    });
    const direct = (httpBaseUrl: string) => isDirectUploadConnection(connection(LAN, httpBaseUrl));
    expect(direct("http://127.0.0.1:3773/")).toBe(true);
    expect(direct("https://desk.tail1234.ts.net/")).toBe(true);
    expect(direct("http://100.101.102.103:3773/")).toBe(true);
    expect(direct("http://192.168.1.10:3773/")).toBe(true);
    expect(direct("http://desk:3773/")).toBe(true);
    expect(direct("https://desk.example.com/")).toBe(false);
    expect(isDirectUploadConnection(connection(LAN, "https://desk.example.com/"), true)).toBe(true);
    // A relay's address says nothing about the path the bytes take.
    expect(isDirectUploadConnection(connection(RELAY, "http://127.0.0.1:3773/"), true)).toBe(false);
    expect(isDirectUploadConnection(null)).toBe(false);
  });

  it("translates the Tailscale HTTPS label", () => {
    const resolve: M = (encodedMsg, options) => {
      const english = mSource(encodedMsg, options);
      return `[${english}]` as typeof english;
    };
    expect(connectionRouteLabelText(TAILNET, resolve)).toBe("[Tailscale HTTPS]");
    expect(
      connectionRouteLabelText(direct("ts", "http://desk.tail1234.ts.net:3773/"), resolve),
    ).toBe("Tailscale");
  });

  it("places a new route after faster kinds and ahead of T3 Connect", () => {
    expect(insertRoute([RELAY], LAN)).toEqual([LAN, RELAY]);
    expect(insertRoute([LAN, RELAY], TAILNET)).toEqual([LAN, TAILNET, RELAY]);
    expect(insertRoute([TAILNET], LAN)).toEqual([LAN, TAILNET]);
    expect(insertRoute([LAN, TAILNET], RELAY)).toEqual([LAN, TAILNET, RELAY]);
    const nas = direct("nas", "http://nas.lan:3773/");
    expect(insertRoute([TAILNET], nas)).toEqual([nas, TAILNET]);
  });

  it("puts a newly paired route ahead of saved routes of the same kind", () => {
    const pasted = direct("lan-2", "http://192.168.1.11:3773/");
    expect(upsertRoute([LAN, TAILNET], pasted)).toEqual([pasted, LAN, TAILNET]);
  });
});

describe("learned routes", () => {
  const paired: ConnectionCatalogEntry = {
    target: LAN.target,
    profile: LAN.profile,
    enabled: true,
  };
  const ids = (routes: ReadonlyArray<ConnectionRoute> | null) =>
    routes?.map((route) => connectionRouteId(route.target)) ?? null;
  const profileOf = (route: ConnectionRoute) => Option.getOrThrow(route.profile);
  const learnedId = (origin: string, credential = "lan") =>
    `learned:${ENVIRONMENT_ID}:${origin}@${credential}`;
  const learnFrom = (
    entry: ConnectionCatalogEntry,
    activeRoute: ConnectionRoute,
    ...urls: ReadonlyArray<string>
  ) =>
    mergeLearnedRoutes({
      entry,
      activeRoute,
      reported: urls.map((httpBaseUrl) => ({ httpBaseUrl })),
      allowInsecure: true,
    });

  it("borrows the paired token for the addresses the server reports", () => {
    const routes = learnFrom(paired, LAN, "https://desk.tail1234.ts.net/")!;
    expect(ids(routes)).toEqual(["lan", learnedId("https://desk.tail1234.ts.net")]);
    expect(profileOf(routes[1]!)).toMatchObject({
      learned: true,
      wsBaseUrl: "wss://desk.tail1234.ts.net/",
    });
    expect(credentialConnectionId(connectionRouteId(routes[1]!.target))).toBe("lan");
  });

  it("replaces a learned address when the server reports a new one", () => {
    const entry = entryWithRoutes(paired, learnFrom(paired, LAN, "http://192.168.1.77:3773/")!);
    expect(ids(learnFrom(entry, LAN, "http://10.0.0.42:3773/"))).toEqual([
      "lan",
      learnedId("http://10.0.0.42:3773"),
    ]);
  });

  it("keeps the borrowed credential when learning over a learned route", () => {
    const first = learnFrom(paired, LAN, "http://10.0.0.42:3773/")!;
    const next = learnFrom(
      entryWithRoutes(paired, first),
      first[1]!,
      "http://10.0.0.42:3773/",
      "https://desk.tail1234.ts.net/",
    );
    expect(ids(next)).toEqual([
      "lan",
      learnedId("http://10.0.0.42:3773"),
      learnedId("https://desk.tail1234.ts.net"),
    ]);
  });

  it("leaves user routes alone and does not learn an address already saved", () => {
    const entry = entryWithRoutes(paired, [LAN, PUBLIC]);
    expect(learnFrom(entry, PUBLIC, "http://192.168.1.10:3773")).toBeNull();
    expect(learnFrom(entry, PUBLIC)).toBeNull();
  });

  it("keeps a token paired over HTTPS off plain HTTP addresses outside the tailnet", () => {
    const routes = mergeLearnedRoutes({
      entry: entryWithRoutes(paired, [PUBLIC]),
      activeRoute: PUBLIC,
      reported: [
        { kind: "lan", httpBaseUrl: "http://192.168.1.10:3773/" },
        { kind: "tailnet", httpBaseUrl: "http://100.101.102.103:3773/" },
        { kind: "tailnet", httpBaseUrl: "https://desk.tail1234.ts.net/" },
      ],
      allowInsecure: true,
    });
    expect(ids(routes)).toEqual([
      learnedId("http://100.101.102.103:3773", "public"),
      learnedId("https://desk.tail1234.ts.net", "public"),
      "public",
    ]);
  });

  it("drops a stale plain HTTP route borrowing an HTTPS-paired token", () => {
    const lanOrigin = "http://10.0.0.42:3773";
    const stale = learned(learnedId(lanOrigin, "public"), `${lanOrigin}/`);
    const entry = entryWithRoutes(paired, [stale, PUBLIC]);
    expect(sendsTokenInClear([stale, PUBLIC], stale)).toBe(true);
    expect(ids(usableRoutes(entry))).toEqual(["public"]);
    expect(ids(learnFrom(entry, PUBLIC, `${lanOrigin}/`))).toEqual(["public"]);
  });

  it("skips plain HTTP from an HTTPS page and never learns loopback", () => {
    expect(
      mergeLearnedRoutes({
        entry: paired,
        activeRoute: LAN,
        reported: [
          { httpBaseUrl: "http://10.0.0.42:3773/" },
          { httpBaseUrl: "https://127.0.0.1:3773/" },
        ],
        allowInsecure: false,
      }),
    ).toBeNull();
  });

  it("removes learned routes along with the route whose credential they borrow", () => {
    const entry = entryWithRoutes(paired, [LAN, PUBLIC]);
    const routes = learnFrom(entry, LAN, "https://desk.tail1234.ts.net/")!;
    expect(ids(routesAfterRemoving(routes, "lan"))).toEqual(["public"]);
    expect(ids(routesAfterRemoving(routes, "public"))).toHaveLength(2);
  });

  it("keeps pull request routing trust when a route is learned", () => {
    const entry = entryWithRoutes(paired, learnFrom(paired, LAN, "http://10.0.0.42:3773/")!);
    expect(pullRequestRoutingConnectionKey(entry)).toBe(pullRequestRoutingConnectionKey(paired));
  });
});
