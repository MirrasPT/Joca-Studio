// Joca Studio — MOVEL-JOCA: onde vive o JOCA visto deste computador. A casa é a máquina do cofre (onda 3):
// o servidor local diz qual é em `joca.vaultStatus` e o JOCA abre-se lá pela ligação de cliente que a app já
// tem. Lê-se ao ligar e ao abrir o JOCA (Lei 2); nada se guarda. Sem ligação à casa, a casa fica `fora` e o
// JOCA local não abre (a memória não se parte em duas).
import { useAtomValue } from "@effect/atom-react";
import {
  ambienteDaCasa,
  casaDoEstado,
  casaDoJoca,
  projetoDoJoca,
  type JocaHost,
} from "@t3tools/client-runtime/state/joca-casa";
import { Atom } from "effect/reactivity";
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { lerEstadoDoCofre } from "./cofre/rpc";

// O servidor local lê um ficheiro pequeno; isto cobre um pedido que se perdeu.
const CORTE_MS = 5_000;

/**
 * A máquina do cofre segundo o servidor local e se foi escolhida (existe `maquina.json`); `undefined` = ainda
 * não se sabe (vale como este computador). `escolhida` undefined = servidor antigo.
 */
export const hostDoCofreLocalAtom = Atom.make<
  { readonly host: JocaHost | null; readonly escolhida: boolean | undefined } | undefined
>(undefined).pipe(Atom.keepAlive, Atom.withLabel("joca-casa:host-local"));

// JOCA-CHEFE: sem casa escolhida (`status.chosen === false`), este computador não cria um JOCA se outro ligado
// já tem o projeto dele; se os dois têm, abre o seu e pede para escolher.
export const casaDoJocaAtom = Atom.make((get) => {
  const local = get(localEnvironmentIdAtom);
  const projects = get(environmentProjects.projectsAtom);
  const lido = get(hostDoCofreLocalAtom);
  return casaDoJoca({
    candidatos: [...get(environmentServerConfigsAtom)]
      .filter(([, config]) => config.jocaWorkspaceRoot)
      .map(([environmentId, config]) => ({
        environmentId,
        host: undefined,
        temJoca: projetoDoJoca(projects, environmentId, config.jocaWorkspaceRoot) !== null,
      })),
    preferir:
      local === null
        ? null
        : { environmentId: local, host: lido?.host, escolhida: lido?.escolhida },
  });
}).pipe(Atom.withLabel("joca-casa"));

export const ambienteDoJocaAtom = Atom.make((get) => ambienteDaCasa(get(casaDoJocaAtom))).pipe(
  Atom.withLabel("joca-casa:ambiente"),
);

export function useCasaDoJoca() {
  return useAtomValue(casaDoJocaAtom);
}

async function lerHostLocal(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const corte = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), CORTE_MS);
  });
  try {
    const resultado = await Promise.race([lerEstadoDoCofre(), corte]);
    if (resultado !== "timeout" && resultado._tag === "Success") {
      appAtomRegistry.set(hostDoCofreLocalAtom, casaDoEstado(resultado.value));
      return;
    }
    appAtomRegistry.set(hostDoCofreLocalAtom, undefined);
    console.warn(
      "[joca-casa] vault status failed",
      resultado === "timeout" ? "timeout" : resultado.error,
    );
  } finally {
    clearTimeout(timer);
  }
}

let emCurso: Promise<void> | null = null;

/** Relê a máquina do cofre no servidor local; um pedido de cada vez (quem chama durante um espera por ele). */
export function refrescarCasaDoJoca(): Promise<void> {
  emCurso ??= lerHostLocal().finally(() => {
    emCurso = null;
  });
  return emCurso;
}

/** Em todas as janelas: relê quando a configuração do servidor local chega ou muda (ligou ou religou). */
export function startCasaDoJoca(): () => void {
  let ultima: unknown = null;
  const ver = () => {
    const local = appAtomRegistry.get(localEnvironmentIdAtom);
    const config =
      local === null
        ? null
        : (appAtomRegistry.get(environmentServerConfigsAtom).get(local) ?? null);
    if (config === ultima) return;
    ultima = config;
    if (config?.jocaWorkspaceRoot) void refrescarCasaDoJoca();
  };
  const pararAmbiente = appAtomRegistry.subscribe(localEnvironmentIdAtom, ver);
  const pararConfigs = appAtomRegistry.subscribe(environmentServerConfigsAtom, ver);
  ver();
  return () => {
    pararAmbiente();
    pararConfigs();
  };
}

export function textoFora(host: JocaHost, resolve: MessageResolver = mSource): string {
  return resolve(
    msg`The assistant lives on ${{ name: host.label }}, which this app isn't connected to. Connect it in Settings → Machines and phone.`,
  );
}

export function textoVarias(resolve: MessageResolver = mSource): string {
  return resolve(msg`There's an assistant on each computer. Choose its home in Settings → Vault.`);
}
