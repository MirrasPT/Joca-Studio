// JOCA: JOCA-CHEFE — o dono libertou todo o acesso ao JOCA (sem travão técnico no sandbox do Codex;
// os limites de não programar ficam apenas como recomendação em `identidade.ts`).
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Layer from "effect/Layer";

import { RuntimePolicyV2 } from "../../../orchestration-v2/RuntimePolicy.ts";

export const politicaDoChefe = (
  policy: ProviderAdapter.ProviderAdapterRuntimePolicy,
  _input: { readonly driverKind: string; readonly eDoJoca: boolean },
): ProviderAdapter.ProviderAdapterRuntimePolicy => policy;

/** Pass-through runtime policy layer: JOCA keeps full access like regular threads. */
export const layerPoliticaDoChefe = Layer.effect(RuntimePolicyV2, RuntimePolicyV2);
