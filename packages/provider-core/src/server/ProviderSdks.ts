import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type pins from "./providerSdkPins.json";

/** An SDK its maker does not let us ship, so the app downloads it when its provider is needed. */
export type ProviderSdkName = keyof typeof pins;

const DISPLAY_NAMES: Record<ProviderSdkName, string> = {
  claude: "Claude",
  cursor: "Grok Build",
};

export const providerSdkPreparing = (sdk: ProviderSdkName) => `Preparing ${DISPLAY_NAMES[sdk]}…`;

export class ProviderSdkError extends Schema.TaggedError<ProviderSdkError>()("ProviderSdkError", {
  sdk: Schema.String,
  reason: Schema.Literals(["offline", "certificate", "server", "verification", "disk", "missing"]),
  /** The certificate error code or HTTP status, for the reasons that have one. */
  code: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  /** Shown to the person as it is. */
  override get message(): string {
    const name = DISPLAY_NAMES[this.sdk as ProviderSdkName] ?? this.sdk;
    switch (this.reason) {
      case "offline":
        return `Could not download what ${name} needs. Check the internet connection and try again.`;
      case "certificate":
        return `Could not download what ${name} needs: the connection's certificate is not trusted (${this.code}). If this computer uses a proxy or private CA, set NODE_USE_SYSTEM_CA=1 or add the CA to NODE_EXTRA_CA_CERTS and restart.`;
      case "server":
        return `Could not download what ${name} needs: the server answered with HTTP ${this.code}. Try again later.`;
      case "verification":
        return `What was downloaded for ${name} did not pass its safety check, so nothing was installed. Try again.`;
      case "disk":
        return `Could not save what ${name} needs. Check the free disk space and try again.`;
      case "missing":
        return `${name} is not prepared on this computer yet.`;
    }
  }
}

export type ProviderSdkState =
  | { readonly status: "ready" | "missing" | "downloading" }
  | {
      readonly status: "failed";
      readonly error: ProviderSdkError;
      /** When a check may download again by itself. Undefined means only if the person asks. */
      readonly retryAt: number | undefined;
    };

export interface ProviderSdksShape {
  /**
   * The folder whose `node_modules` holds the SDK, downloaded first when it is not there. Undefined
   * means the SDK is a normal dependency, as in development. A download that failed its safety
   * check is repeated only when `asked`, by a person who saw it fail.
   */
  readonly ensure: (
    sdk: ProviderSdkName,
    options?: { readonly asked: boolean },
  ) => Effect.Effect<string | undefined, ProviderSdkError>;
  /** Like `ensure`, but fails instead of downloading. */
  readonly installed: (sdk: ProviderSdkName) => Effect.Effect<string | undefined, ProviderSdkError>;
  readonly state: (sdk: ProviderSdkName) => Effect.Effect<ProviderSdkState>;
  /** Every later state, without the current one. */
  readonly changes: (sdk: ProviderSdkName) => Stream.Stream<ProviderSdkState>;
}

/** The one place that says where a provider's SDK is loaded from. */
export const ProviderSdks = Context.Reference<ProviderSdksShape>(
  "@t3tools/provider-core/server/ProviderSdks",
  {
    defaultValue: () => ({
      ensure: () => Effect.undefined,
      installed: () => Effect.undefined,
      state: () => Effect.succeed({ status: "ready" }),
      changes: () => Stream.empty,
    }),
  },
);

export interface ProviderSdkPreparation {
  readonly preparation: "downloading" | "failed";
  readonly message: string;
}

/**
 * Why a status check runs. `show` only tells how the download is going and never starts one: a
 * download changes the state and each change is shown, so it would go round forever.
 */
export const ProviderSdkCheck = Context.Reference<"show" | "automatic" | "asked">(
  "@t3tools/provider-core/server/ProviderSdkCheck",
  { defaultValue: () => "automatic" },
);

/** What a provider's status check shows while its SDK is not there, starting the download if due. */
export const makeProviderSdkPreparation = Effect.fn("makeProviderSdkPreparation")(function* (
  sdk: ProviderSdkName,
) {
  const sdks = yield* ProviderSdks;
  const showing = Effect.provideService(ProviderSdkCheck, "show");
  return {
    /** Runs `refresh`, only to show it, when the download starts, ends or fails. */
    refreshOnChange: (refresh: Effect.Effect<unknown>): Effect.Effect<void, never, Scope.Scope> =>
      sdks.changes(sdk).pipe(
        // A refresh can wait on the network, and the next change must not wait for it.
        Stream.runForEach(() => Effect.forkScoped(showing(refresh))),
        Effect.forkScoped,
        Effect.asVoid,
      ),
    isReady: sdks.state(sdk).pipe(Effect.map((state) => state.status === "ready")),
    prepare: Effect.gen(function* () {
      const state = yield* sdks.state(sdk);
      const check = yield* ProviderSdkCheck;
      const asked = check === "asked";
      if (state.status === "failed" || state.status === "missing") {
        const failure = state.status === "failed" ? state : undefined;
        const due =
          failure === undefined ||
          (failure.retryAt !== undefined && failure.retryAt <= (yield* Clock.currentTimeMillis));
        if (!asked && (check === "show" || !due)) {
          const error = failure?.error ?? new ProviderSdkError({ sdk, reason: "missing" });
          return { preparation: "failed", message: error.message };
        }
        yield* Effect.forkDetach(sdks.ensure(sdk, { asked }));
      }
      return { preparation: "downloading", message: providerSdkPreparing(sdk) };
    }) as Effect.Effect<ProviderSdkPreparation>,
  };
});
