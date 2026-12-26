// oxlint-disable effecttsgo/global-console -- runs in the app's UI, outside an Effect runtime.
// The voice conversation's own voice when Read Aloud is off: Tiny Voca (European Portuguese), made
// on this computer. It downloads on first use; until then the system voice reads.
import type { ClientSettings, EnvironmentId, ReadAloudSettings } from "@t3tools/contracts";

const TINY_VOCA = "tiny-voca-pt-pt";

/** What this voice asks of an environment; see `servidorDeVozes`. */
export interface ServidorDeVozes {
  /** Its local voices, or null while it is not connected. */
  readonly catalogo: (environmentId: EnvironmentId) => Promise<{
    readonly models: ReadonlyArray<{
      readonly id: string;
      readonly install?: { readonly state: string; readonly size?: number | undefined } | undefined;
    }>;
  } | null>;
  readonly descarregar: (environmentId: EnvironmentId, modelo: string) => Promise<unknown>;
}

/**
 * Read-aloud settings for Tiny Voca on `environmentId`, or null while it is not there. A call
 * that finds it missing starts its download and says so through `aDescarregar`, and through
 * `aoFalhar` if it does not arrive.
 */
export async function vozDoComputador(
  input: {
    readonly environmentId: EnvironmentId;
    readonly voz: ClientSettings["jocaLiveVoz"];
    readonly settings: ReadAloudSettings;
    readonly aDescarregar: (bytes: number) => void;
    readonly aoFalhar: () => void;
  },
  servidor: ServidorDeVozes,
): Promise<ReadAloudSettings | null> {
  const catalog = await servidor.catalogo(input.environmentId);
  const install = catalog?.models.find((model) => model.id === TINY_VOCA)?.install;
  // The catalog error can be about the other engine, which this voice does not use.
  if (!install) return null;
  if (install.state === "installed")
    return {
      ...input.settings,
      provider: "local",
      environmentId: input.environmentId,
      model: TINY_VOCA,
      voice: input.voz,
      language: "pt-PT",
    };
  if (install.state === "downloadable") {
    input.aDescarregar(install.size ?? 0);
    void servidor.descarregar(input.environmentId, TINY_VOCA).catch((error) => {
      console.warn("[joca] the Portuguese voice did not download", error);
      input.aoFalhar();
    });
  }
  return null;
}
