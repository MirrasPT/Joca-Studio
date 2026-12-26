import { DEFAULT_CLIENT_SETTINGS, EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { vozDoComputador } from "./vozDoComputador.ts";

it("uses the installed Portuguese voice even when the catalog reports another engine's error", async () => {
  const settings = await vozDoComputador(
    {
      environmentId: EnvironmentId.make("environment"),
      voz: DEFAULT_CLIENT_SETTINGS.jocaLiveVoz,
      settings: DEFAULT_CLIENT_SETTINGS.readAloud,
      aDescarregar: () => {},
      aoFalhar: () => {},
    },
    {
      // A Linux machine without the other engine: it has an error, and this voice is installed.
      catalogo: async () => ({
        error: "audio.cpp is not available on this platform.",
        models: [{ id: "tiny-voca-pt-pt", install: { state: "installed" } }],
      }),
      descarregar: async () => {},
    },
  );
  expect(settings).toMatchObject({ provider: "local", model: "tiny-voca-pt-pt" });
});
