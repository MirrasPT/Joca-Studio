// Joca Studio — MOVEL-JOCA: onde vive o JOCA visto do telemóvel. A casa é a máquina do cofre (onda 3): cada
// servidor com JOCA diz em `joca.vaultStatus` para onde aponta e ganha a máquina para onde os outros apontam
// (`casaDoJoca`, client-runtime). Lê-se ao ligar e ao tocar na entrada (Lei 2); nada se guarda no aparelho.
// JOCA-CHEFE: cada servidor diz também se a casa foi escolhida lá, e cada um conta se já tem o projeto do JOCA.
import { useAtomValue } from "@effect/atom-react";
import {
  ambienteDaCasa,
  casaDoEstado,
  casaDoJoca,
  projetoDoJoca,
  type JocaHost,
} from "@t3tools/client-runtime/state/joca-casa";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { savedConnectionsByIdAtom } from "../../state/use-remote-environment-registry";
import { lerEstadoDoCofre } from "../cofre/rpc";

interface LidoDoCofre {
  readonly host: JocaHost | null;
  /** Existe `maquina.json` nesse servidor; undefined = servidor antigo. */
  readonly escolhida: boolean | undefined;
}

/** O que cada servidor com JOCA respondeu; ausente = ainda sem resposta (vale como esta máquina). */
export const hostsDoJocaAtom = Atom.make<ReadonlyMap<EnvironmentId, LidoDoCofre>>(new Map()).pipe(
  Atom.keepAlive,
  Atom.withLabel("joca-casa:hosts"),
);

export const casaDoJocaAtom = Atom.make((get) => {
  const hosts = get(hostsDoJocaAtom);
  const projects = get(environmentProjects.projectsAtom);
  const ligacoes = get(savedConnectionsByIdAtom);
  const nome = (environmentId: EnvironmentId) =>
    ligacoes[environmentId]?.environmentLabel ?? environmentId;
  const candidatos = [...get(environmentServerConfigsAtom)]
    .filter(([, config]) => config.jocaWorkspaceRoot)
    // Ordem estável: pelo nome da máquina, depois pelo id.
    .sort(([a], [b]) => nome(a).localeCompare(nome(b)) || a.localeCompare(b))
    .map(([environmentId, config]) => ({
      environmentId,
      host: hosts.get(environmentId)?.host,
      escolhida: hosts.get(environmentId)?.escolhida,
      temJoca: projetoDoJoca(projects, environmentId, config.jocaWorkspaceRoot) !== null,
    }));
  return casaDoJoca({ candidatos });
}).pipe(Atom.withLabel("joca-casa"));

export const ambienteDoJocaAtom = Atom.make((get) => ambienteDaCasa(get(casaDoJocaAtom))).pipe(
  Atom.withLabel("joca-casa:ambiente"),
);

export function useCasaDoJoca() {
  return useAtomValue(casaDoJocaAtom);
}

export function useAmbienteDoJocaCasa(): EnvironmentId | null {
  return useAtomValue(ambienteDoJocaAtom);
}

function gravar(environmentId: EnvironmentId, lido: LidoDoCofre | undefined): void {
  const atual = appAtomRegistry.get(hostsDoJocaAtom);
  const antes = atual.get(environmentId);
  if (
    lido === undefined
      ? antes === undefined
      : antes?.host === lido.host && antes.escolhida === lido.escolhida
  ) {
    return;
  }
  const novo = new Map(atual);
  if (lido === undefined) novo.delete(environmentId);
  else novo.set(environmentId, lido);
  appAtomRegistry.set(hostsDoJocaAtom, novo);
}

const emCurso = new Map<EnvironmentId, Promise<void>>();

/** Um pedido de cada vez por servidor; o `correr` dos avisos já corta aos 15 s (Lei 1). */
function lerHost(environmentId: EnvironmentId): Promise<void> {
  const pedido =
    emCurso.get(environmentId) ??
    lerEstadoDoCofre(environmentId)
      .then((resultado) => {
        if (resultado._tag === "Success") {
          gravar(environmentId, casaDoEstado(resultado.value));
          return;
        }
        gravar(environmentId, undefined);
        console.warn("[joca-casa] vault status failed", environmentId, resultado.error);
      })
      .finally(() => emCurso.delete(environmentId));
  emCurso.set(environmentId, pedido);
  return pedido;
}

function ambientesComJoca(): ReadonlyArray<EnvironmentId> {
  return [...appAtomRegistry.get(environmentServerConfigsAtom)].flatMap(([environmentId, config]) =>
    config.jocaWorkspaceRoot ? [environmentId] : [],
  );
}

/** Relê a máquina do cofre em todos os servidores com JOCA (ao tocar na entrada). */
export async function refrescarCasaDoJoca(): Promise<void> {
  await Promise.all(ambientesComJoca().map(lerHost));
}

/** Relê um servidor quando a configuração dele chega ou muda de objeto (ligou ou religou). */
export function startCasaDoJoca(): () => void {
  const vistas = new Map<EnvironmentId, unknown>();
  const ver = () => {
    for (const [environmentId, config] of appAtomRegistry.get(environmentServerConfigsAtom)) {
      if (!config.jocaWorkspaceRoot || vistas.get(environmentId) === config) continue;
      vistas.set(environmentId, config);
      void lerHost(environmentId);
    }
  };
  const parar = appAtomRegistry.subscribe(environmentServerConfigsAtom, ver);
  ver();
  return parar;
}
