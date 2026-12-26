import type { JocaHost } from "@t3tools/client-runtime/state/joca-casa";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, type JocaVaultStatus, type ServerConfig } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import {
  ambienteDoJocaAtom,
  casaDoJocaAtom,
  hostDoCofreLocalAtom,
  refrescarCasaDoJoca,
  textoFora,
  textoVarias,
} from "./casa";
import { lerEstadoDoCofre } from "./cofre/rpc";

vi.mock(import("./cofre/rpc"), async (importOriginal) => ({
  ...(await importOriginal()),
  lerEstadoDoCofre: vi.fn(),
}));

const LOCAL = EnvironmentId.make("environment-local");
const A = EnvironmentId.make("environment-a");
const hostA: JocaHost = { environmentId: A, label: "Mac" };

const RAIZ = "C:\\Users\\dono\\.joca-studio\\joca";
const comJoca = { jocaWorkspaceRoot: RAIZ } as unknown as ServerConfig;
const projetoJoca = (environmentId: EnvironmentId) =>
  ({
    environmentId,
    id: `joca-${environmentId}`,
    workspaceRoot: RAIZ,
  }) as unknown as EnvironmentProject;

const registries: AtomRegistry.AtomRegistry[] = [];
afterEach(() => {
  for (const registry of registries.splice(0)) registry.dispose();
  vi.mocked(lerEstadoDoCofre).mockReset();
  vi.restoreAllMocks();
  appAtomRegistry.set(hostDoCofreLocalAtom, undefined);
});

function registo(input: {
  readonly host: JocaHost | null | undefined;
  readonly ambientes: ReadonlyArray<EnvironmentId>;
  readonly escolhida?: boolean;
  /** The environments where JOCA's project already exists. */
  readonly comProjeto?: ReadonlyArray<EnvironmentId>;
}) {
  const registry = AtomRegistry.make({
    initialValues: [
      [localEnvironmentIdAtom, LOCAL],
      [
        environmentServerConfigsAtom,
        new Map(input.ambientes.map((environmentId) => [environmentId, comJoca])),
      ],
      [
        hostDoCofreLocalAtom,
        input.host === undefined ? undefined : { host: input.host, escolhida: input.escolhida },
      ],
      [
        environmentProjects.projectsAtom,
        (input.comProjeto ?? []).map(projetoJoca),
        { skipInitialRun: true },
      ],
    ],
  });
  registries.push(registry);
  return registry;
}

describe("casaDoJocaAtom", () => {
  it("opens the local JOCA when this computer keeps the vault", () => {
    const registry = registo({ host: null, ambientes: [LOCAL, A] });
    expect(registry.get(casaDoJocaAtom)).toEqual({ tipo: "uma", environmentId: LOCAL });
    expect(registry.get(ambienteDoJocaAtom)).toBe(LOCAL);
  });

  it("opens the vault machine's JOCA over the client connection", () => {
    const registry = registo({ host: hostA, ambientes: [LOCAL, A] });
    expect(registry.get(ambienteDoJocaAtom)).toBe(A);
  });

  it("never falls back to the local JOCA when the vault machine isn't connected", () => {
    const registry = registo({ host: hostA, ambientes: [LOCAL] });
    expect(registry.get(casaDoJocaAtom)).toEqual({ tipo: "fora", host: hostA });
    expect(registry.get(ambienteDoJocaAtom)).toBeNull();
    expect(textoFora(hostA)).toBe(
      "The assistant lives on Mac, which this app isn't connected to. Connect it in Settings → Machines and phone.",
    );
  });

  it("treats an unread vault machine as this computer", () => {
    const registry = registo({ host: undefined, ambientes: [LOCAL, A] });
    expect(registry.get(ambienteDoJocaAtom)).toBe(LOCAL);
  });

  it("opens the local JOCA when this computer was chosen, even if another one has a JOCA", () => {
    const registry = registo({
      host: null,
      escolhida: true,
      ambientes: [LOCAL, A],
      comProjeto: [A],
    });
    expect(registry.get(casaDoJocaAtom)).toEqual({ tipo: "uma", environmentId: LOCAL });
  });

  it("uses another computer's JOCA instead of creating one here when nothing was chosen", () => {
    const registry = registo({
      host: null,
      escolhida: false,
      ambientes: [LOCAL, A],
      comProjeto: [A],
    });
    expect(registry.get(casaDoJocaAtom)).toEqual({ tipo: "uma", environmentId: A });
  });

  it("opens its own JOCA and asks to choose when both computers already have one", () => {
    const registry = registo({
      host: null,
      escolhida: false,
      ambientes: [LOCAL, A],
      comProjeto: [LOCAL, A],
    });
    expect(registry.get(casaDoJocaAtom)).toEqual({
      tipo: "varias",
      environmentId: LOCAL,
      outras: [A],
    });
    expect(textoVarias()).toBe(
      "There's an assistant on each computer. Choose its home in Settings → Vault.",
    );
  });

  it("keeps the local JOCA when nothing was chosen and no other computer has one", () => {
    const registry = registo({ host: null, escolhida: false, ambientes: [LOCAL, A] });
    expect(registry.get(casaDoJocaAtom)).toEqual({ tipo: "uma", environmentId: LOCAL });
  });
});

describe("refrescarCasaDoJoca", () => {
  const status = (host: JocaHost | null, chosen?: boolean) =>
    ({ host, ...(chosen === undefined ? {} : { chosen }) }) as unknown as JocaVaultStatus;

  it("keeps the vault machine the local server names, one request at a time", async () => {
    vi.mocked(lerEstadoDoCofre).mockResolvedValue({
      _tag: "Success",
      value: status(hostA, true),
    });
    await Promise.all([refrescarCasaDoJoca(), refrescarCasaDoJoca()]);
    expect(lerEstadoDoCofre).toHaveBeenCalledTimes(1);
    expect(appAtomRegistry.get(hostDoCofreLocalAtom)).toEqual({ host: hostA, escolhida: true });
  });

  it("forgets the vault machine and says why when the read fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    appAtomRegistry.set(hostDoCofreLocalAtom, { host: hostA, escolhida: true });
    vi.mocked(lerEstadoDoCofre).mockResolvedValue({ _tag: "Failure", error: "boom" });
    await refrescarCasaDoJoca();
    expect(appAtomRegistry.get(hostDoCofreLocalAtom)).toBeUndefined();
    expect(warn).toHaveBeenCalledWith("[joca-casa] vault status failed", "boom");
  });
});
