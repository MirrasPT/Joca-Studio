import {
  type JocaBotPromoteInput,
  type JocaBotsElsewhereInput,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { promover } from "./JocaBots.ts";
import { botsNoutrasMaquinas } from "./noPar.ts";
import { mudancasDosRetidos } from "./retidos.ts";

export const handlers = Effect.gen(function* () {
  const threads = yield* ThreadManagementService;
  return {
    [WS_METHODS.jocaBotPromote]: (input: JocaBotPromoteInput) =>
      promover({ ...input, by: "user" }).pipe(
        Effect.provideService(ThreadManagementService, threads),
      ),
    [WS_METHODS.jocaBotsElsewhere]: ({ threadIds }: typeof JocaBotsElsewhereInput.Type) =>
      botsNoutrasMaquinas(threadIds),
    [WS_METHODS.jocaBotsHeldSubscribe]: () => mudancasDosRetidos,
  };
});

export const services = Layer.empty;
