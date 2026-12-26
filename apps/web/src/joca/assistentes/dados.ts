import { useAtomValue } from "@effect/atom-react";
import { jocaAssistantsRefusal } from "@t3tools/client-runtime/state/joca-assistentes";
import { createJocaAssistantsReadingAtoms } from "@t3tools/client-runtime/state/joca-assistentes-ao-vivo";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  type AssistantId,
  type EnvironmentId,
  type JocaAssistantCreateInput,
  type JocaAssistantDeleteInput,
  type JocaAssistantImageSetInput,
  type JocaAssistantImportEndInput,
  type JocaAssistantSkillsSetInput,
  type JocaAssistantUpdateInput,
  WS_METHODS,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { environmentSummaries } from "../../state/presentation";
import { expectsPrimaryEnvironment } from "../../state/shell";
import { correrEm } from "../assistente/avisos/rpc";
import { permissionsLive } from "../permissoes/rpc";
import { chaveDoAssistente, type ListaDosAssistentes, montarLista } from "./lista";

const leituras = createJocaAssistantsReadingAtoms(connectionAtomRuntime);

/** One subscription per machine for the whole app, whoever reads it. */
export const leituraDaMaquinaAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    AsyncResult.getOrElse(get(leituras({ environmentId, input: {} })), () => null),
  ).pipe(Atom.withLabel(`joca:assistentes:leitura:${environmentId}`)),
);

/** What this app is deleting right now, by machine and assistant. */
const aApagarAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("joca:assistentes:a-apagar"),
);

/** Another device's deletion reads like one that stopped until this has passed. */
const A_APAGAR_LA_FORA_MS = 15_000;

/** Whether this app only just saw the assistant being deleted. */
const aApagarHaPoucoAtom = Atom.family((chave: string) =>
  Atom.writable<boolean, boolean>(
    (get) => {
      const relogio = setTimeout(() => get.setSelf(false), A_APAGAR_LA_FORA_MS);
      get.addFinalizer(() => clearTimeout(relogio));
      return true;
    },
    (ctx, valor) => ctx.setSelf(valor),
  ).pipe(Atom.keepAlive, Atom.withLabel(`joca:assistentes:a-apagar-ha-pouco:${chave}`)),
);

/** This computer's own machine may still be on its way: until then nobody can say there are none. */
const porDescobrirAtom = Atom.make((get) => {
  const catalogo = get(environmentCatalog.catalogValueAtom);
  return (
    !catalogo.isReady ||
    (expectsPrimaryEnvironment() &&
      ![...catalogo.entries.values()].some(
        ({ target }) => target._tag === "PrimaryConnectionTarget",
      ))
  );
}).pipe(Atom.withLabel("joca:assistentes:por-descobrir"));

export const listaDosAssistentesAtom = Atom.make((get): ListaDosAssistentes => {
  const maquinas = get(environmentSummaries.environmentsAtom).map((ligacao) => {
    const { environmentId } = ligacao;
    const pedidos =
      AsyncResult.getOrElse(get(permissionsLive({ environmentId, input: {} })), () => null)
        ?.requests ?? [];
    return {
      environmentId,
      label: ligacao.environmentLabel,
      ligacao,
      leitura: get(leituraDaMaquinaAtom(environmentId)),
      pedidos: (assistantId: AssistantId) =>
        pedidos.filter((pedido) => pedido.state === "open" && pedido.assistantId === assistantId)
          .length,
    };
  });
  const aApagar = new Set(get(aApagarAtom));
  for (const { environmentId, leitura } of maquinas) {
    for (const { id, state } of leitura?.snapshot?.assistants ?? []) {
      const chave = chaveDoAssistente(environmentId, id);
      if (state === "deleting" && get(aApagarHaPoucoAtom(chave))) aApagar.add(chave);
    }
  }
  return montarLista(maquinas, { aApagar, porDescobrir: get(porDescobrirAtom) });
}).pipe(Atom.withLabel("joca:assistentes:lista"));

export const useListaDosAssistentes = () => useAtomValue(listaDosAssistentesAtom);

const comando = {
  criar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-create",
    tag: WS_METHODS.jocaAssistantCreate,
  }),
  mudar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-update",
    tag: WS_METHODS.jocaAssistantUpdate,
  }),
  imagem: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-image-set",
    tag: WS_METHODS.jocaAssistantImageSet,
  }),
  apagar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-delete",
    tag: WS_METHODS.jocaAssistantDelete,
  }),
  verificar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-import-retry",
    tag: WS_METHODS.jocaAssistantImportRetry,
  }),
  encerrar: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-import-end",
    tag: WS_METHODS.jocaAssistantImportEnd,
  }),
  lerSkills: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-skills-read",
    tag: WS_METHODS.jocaAssistantSkillsRead,
  }),
  mudarSkills: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:joca:assistant-skills-set",
    tag: WS_METHODS.jocaAssistantSkillsSet,
  }),
};

// Creating writes a folder, a project and a chat; deleting moves the folder away; checking copies it.
const PRAZO_LONGO_MS = 60_000;

export const criarAssistente = (environmentId: EnvironmentId, input: JocaAssistantCreateInput) =>
  correrEm(environmentId, comando.criar, input, PRAZO_LONGO_MS);
export const mudarAssistente = (environmentId: EnvironmentId, input: JocaAssistantUpdateInput) =>
  correrEm(environmentId, comando.mudar, input);
export const mudarImagem = (environmentId: EnvironmentId, input: JocaAssistantImageSetInput) =>
  correrEm(environmentId, comando.imagem, input);
export async function apagarAssistente(
  environmentId: EnvironmentId,
  input: JocaAssistantDeleteInput,
) {
  const chave = chaveDoAssistente(environmentId, input.assistantId);
  appAtomRegistry.update(aApagarAtom, (atuais) => new Set([...atuais, chave]));
  try {
    const resultado = await correrEm(environmentId, comando.apagar, input, PRAZO_LONGO_MS);
    if (resultado._tag === "Success") return resultado;
    // Another device got there first: deleted is what was asked for. Where it kept the folder is
    // only said there.
    if (jocaAssistantsRefusal(resultado.cause) === "not-found")
      return { _tag: "Success" as const, value: { keptFolder: null } };
    // It stopped here: nothing is deleting it anymore.
    appAtomRegistry.set(aApagarHaPoucoAtom(chave), false);
    return resultado;
  } finally {
    appAtomRegistry.update(
      aApagarAtom,
      (atuais) => new Set([...atuais].filter((outra) => outra !== chave)),
    );
  }
}
export const verificarImportacao = (environmentId: EnvironmentId) =>
  correrEm(environmentId, comando.verificar, {}, PRAZO_LONGO_MS);
export const encerrarImportacao = (
  environmentId: EnvironmentId,
  decision: JocaAssistantImportEndInput["decision"],
) => correrEm(environmentId, comando.encerrar, { decision }, PRAZO_LONGO_MS);
export const lerSkills = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  correrEm(environmentId, comando.lerSkills, { assistantId });
export const mudarSkills = (environmentId: EnvironmentId, input: JocaAssistantSkillsSetInput) =>
  correrEm(environmentId, comando.mudarSkills, input);

export interface AssistenteApagado {
  readonly name: string;
  readonly maquina: string;
  /** Null when another device deleted it. */
  readonly pasta: string | null;
}

/** What the list says after a deletion. Kept here because changing page draws everything anew. */
const apagadoAtom = Atom.make<AssistenteApagado | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("joca:assistentes:apagado"),
);
export const useApagado = () => useAtomValue(apagadoAtom);
export const mostrarApagado = (apagado: AssistenteApagado | null) =>
  appAtomRegistry.set(apagadoAtom, apagado);

/** One window for the whole app: the list, the settings and the shortcut open the same one. */
const janelaDeCriarAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("joca:assistentes:janela-de-criar"),
);
export const useJanelaDeCriar = () => useAtomValue(janelaDeCriarAtom);
export const mostrarJanelaDeCriar = (aberta: boolean) =>
  appAtomRegistry.set(janelaDeCriarAtom, aberta);

/** The server decides; this only hides what it would refuse. */
export const usePodeGerir = (environmentId: EnvironmentId | null) =>
  useAtomValue(comando.criar.permissionAtom(environmentId));

const maquinasQueSeGeremAtom = Atom.make(
  (get): ReadonlySet<EnvironmentId> =>
    new Set(
      get(listaDosAssistentesAtom)
        .maquinas.map(({ environmentId }) => environmentId)
        .filter((environmentId) => get(comando.criar.permissionAtom(environmentId))),
    ),
).pipe(Atom.withLabel("joca:assistentes:maquinas-que-se-gerem"));
export const useMaquinasQueSeGerem = () => useAtomValue(maquinasQueSeGeremAtom);
