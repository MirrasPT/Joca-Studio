import { type JocaPreviewResolveInput, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { resolvePreviewResource } from "./previewResource.ts";

export const handlers = Effect.succeed({
  [WS_METHODS.jocaPreviewResolve]: (input: JocaPreviewResolveInput) =>
    resolvePreviewResource(input),
});

export const services = Layer.empty;
