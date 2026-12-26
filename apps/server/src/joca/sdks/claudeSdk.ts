import { ProviderSdks } from "@t3tools/provider-core/server/ProviderSdks";
import { loadProviderModule } from "@t3tools/provider-core/server/lazyAdapter";
import * as Effect from "effect/Effect";

import { importClaudeSdk } from "./claudeSdkModule.ts";

/** The Claude Agent SDK, downloaded first on a computer that does not have it yet. */
export const loadClaudeSdk = Effect.gen(function* () {
  const directory = yield* (yield* ProviderSdks).ensure("claude");
  return yield* loadProviderModule(() => importClaudeSdk(directory));
}).pipe(Effect.withSpan("loadClaudeSdk"));

/** For status checks and lists, which must neither download nor wait: fails until it is there. */
export const loadInstalledClaudeSdk = Effect.gen(function* () {
  const directory = yield* (yield* ProviderSdks).installed("claude");
  return yield* loadProviderModule(() => importClaudeSdk(directory));
}).pipe(Effect.withSpan("loadInstalledClaudeSdk"));
