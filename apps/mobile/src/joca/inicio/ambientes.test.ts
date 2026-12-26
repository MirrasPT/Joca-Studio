import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { jocaAmbientesSoltos } from "./ambientes";

const env = (id: string, connectionState: EnvironmentConnectionPhase) => ({
  environmentId: EnvironmentId.make(id),
  environmentLabel: id,
  connectionState,
});

describe("jocaAmbientesSoltos", () => {
  it("lists every connected machine that offers a folder without a project, projects or not", () => {
    const serverConfigs = new Map([
      [EnvironmentId.make("Mac"), { scratchWorkspaceRoot: "/Users/r/.joca/scratch" }],
      // Rui_Home has no projects at all: only its scratch folder counts.
      [EnvironmentId.make("Rui_Home"), { scratchWorkspaceRoot: "C:\\Users\\r\\scratch" }],
      [EnvironmentId.make("Velho"), {}],
      [EnvironmentId.make("Desligado"), { scratchWorkspaceRoot: "/scratch" }],
    ]);

    expect(
      jocaAmbientesSoltos(
        [
          env("Mac", "connected"),
          env("Rui_Home", "connected"),
          env("Velho", "connected"),
          env("Desligado", "offline"),
          env("SemConfig", "connected"),
        ],
        serverConfigs,
      ).map((environment) => environment.environmentLabel),
    ).toEqual(["Mac", "Rui_Home"]);
  });
});
