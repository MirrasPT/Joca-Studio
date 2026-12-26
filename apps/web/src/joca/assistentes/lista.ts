import type {
  JocaAssistantsReading,
  JocaMachineConnection,
  JocaMachineNotice,
} from "@t3tools/client-runtime/state/joca-assistentes-ao-vivo";
import { jocaMachineNotice } from "@t3tools/client-runtime/state/joca-assistentes-ao-vivo";
import type {
  AssistantId,
  EnvironmentId,
  JocaAssistant,
  JocaAssistantImportStatus,
} from "@t3tools/contracts";

export const chaveDoAssistente = (environmentId: EnvironmentId, assistantId: AssistantId) =>
  `${environmentId}:${assistantId}`;

export interface AssistenteNaLista {
  readonly assistente: JocaAssistant;
  readonly environmentId: EnvironmentId;
  readonly maquina: string;
  readonly ligada: boolean;
  readonly suspenso: boolean;
  /** This app is deleting it right now; otherwise a `deleting` one is one that didn't finish. */
  readonly aApagar: boolean;
  /** Permission requests waiting for an answer, from its chats and its bots. */
  readonly pedidos: number;
  /** What came along when this assistant was the only one the app had. */
  readonly importacao: JocaAssistantImportStatus | null;
}

export interface MaquinaDosAssistentes {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly ligada: boolean;
  /** Connected, with its list read: an assistant can be created there. */
  readonly pronta: boolean;
  /** Its assistants in the list, if any, are the ones from before. */
  readonly temLista: boolean;
  readonly aviso: JocaMachineNotice | null;
}

export interface ListaDosAssistentes {
  /** This computer's own machine is still being looked for. */
  readonly porDescobrir: boolean;
  /** Every machine this device knows, also the ones that are off. */
  readonly maquinas: ReadonlyArray<MaquinaDosAssistentes>;
  readonly assistentes: ReadonlyArray<AssistenteNaLista>;
}

export interface EntradaDaMaquina {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly ligacao: JocaMachineConnection;
  readonly leitura: JocaAssistantsReading | null;
  readonly pedidos: (assistantId: AssistantId) => number;
}

/** Every machine's assistants, each with its last known state while its machine is off. */
export function montarLista(
  entradas: ReadonlyArray<EntradaDaMaquina>,
  estado: { readonly aApagar: ReadonlySet<string>; readonly porDescobrir: boolean },
): ListaDosAssistentes {
  const assistentes: Array<AssistenteNaLista> = [];
  const maquinas = entradas.map(({ environmentId, label, leitura, ligacao, pedidos }) => {
    const ligada = ligacao.connectionState === "connected";
    const retrato = leitura?.snapshot ?? null;
    for (const assistente of retrato?.assistants ?? []) {
      assistentes.push({
        assistente,
        environmentId,
        maquina: label,
        ligada,
        suspenso: retrato?.suspendedAt != null,
        aApagar: estado.aApagar.has(chaveDoAssistente(environmentId, assistente.id)),
        pedidos: pedidos(assistente.id),
        importacao: retrato?.import?.assistantId === assistente.id ? retrato.import : null,
      });
    }
    const aviso = jocaMachineNotice(ligacao, leitura);
    return {
      environmentId,
      label,
      ligada,
      pronta: ligada && aviso === null,
      temLista: retrato !== null,
      aviso,
    };
  });
  return {
    porDescobrir: estado.porDescobrir,
    maquinas,
    assistentes: assistentes.sort(
      (a, b) =>
        a.assistente.name.localeCompare(b.assistente.name) ||
        a.maquina.localeCompare(b.maquina) ||
        a.assistente.id.localeCompare(b.assistente.id),
    ),
  };
}

/** The one an address names. An old address has no machine, and may then mean more than one. */
export const assistentesDoEndereco = (
  assistentes: ReadonlyArray<AssistenteNaLista>,
  alvo: { readonly assistantId: string; readonly environmentId: string | null },
): ReadonlyArray<AssistenteNaLista> =>
  assistentes.filter(
    ({ assistente, environmentId }) =>
      assistente.id === alvo.assistantId &&
      (alvo.environmentId === null || environmentId === alvo.environmentId),
  );

/** Where the shortcut goes: the assistant whose chat was opened last, else the first one ready. */
export function ultimoUsado(
  assistentes: ReadonlyArray<AssistenteNaLista>,
  ultimoChat: string | null,
): AssistenteNaLista | null {
  const prontos = assistentes.filter(({ assistente }) => assistente.state === "ready");
  return (
    prontos.find(
      ({ assistente, environmentId }) =>
        `${environmentId}:${assistente.mainThreadId}` === ultimoChat,
    ) ??
    prontos[0] ??
    null
  );
}
