import {
  type JocaGithubAccountInput,
  type JocaGithubStatusInput,
  type JocaGithubTrustInput,
  WS_METHODS,
} from "@t3tools/contracts";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SourceControlBuiltInDrivers from "../../sourceControl/builtInDrivers.ts";
import * as SourceControlDiscovery from "../../sourceControl/SourceControlDiscovery.ts";
import * as SourceControlProviderRegistry from "../../sourceControl/SourceControlProviderRegistry.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../../vcs/VcsDriverRegistry.ts";
import * as VcsProjectConfig from "../../vcs/VcsProjectConfig.ts";
import { GithubAccount, layerAccount, layerSettingsStore } from "./conta.ts";
import * as JocaGithub from "./JocaGithub.ts";

export const handlers = Effect.gen(function* () {
  const github = yield* JocaGithub.JocaGithub;
  const account = yield* GithubAccount;
  return {
    [WS_METHODS.jocaGithubOverview]: () => github.overview,
    [WS_METHODS.jocaGithubStatus]: (input: JocaGithubStatusInput) => github.status(input.projectId),
    [WS_METHODS.jocaGithubAccount]: (input: JocaGithubAccountInput) => account.change(input),
    /** From an app of 1.1.3: no push waits for a yes any more, listed or not. */
    [WS_METHODS.jocaGithubTrust]: (_input: JocaGithubTrustInput) =>
      Effect.succeed({ state: "saved" as const }),
  };
});

export const services = Layer.mergeAll(JocaGithub.layer, layerAccount).pipe(
  Layer.provide(layerSettingsStore),
  // Built here as the WebSocket handlers build theirs: the server keeps none for everyone.
  Layer.provide(
    SourceControlDiscovery.layer.pipe(
      Layer.provide(
        SourceControlProviderRegistry.layer.pipe(
          Layer.provide(SourceControlBuiltInDrivers.layer),
          Layer.provideMerge(GitVcsDriver.layer),
          Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(VcsProjectConfig.layer))),
        ),
      ),
    ),
  ),
);
