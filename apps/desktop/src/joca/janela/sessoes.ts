// As sessões que a janela pequena mostra, uma linha cada. Sem Electron, para se testar.
import type { JocaOverlayAction, JocaOverlaySession, JocaOverlayState } from "@t3tools/contracts";

/** Quem a abriu: a página acaba com as suas ao recarregar; as do processo principal ficam. */
export type Origem = "pagina" | "principal";

const ACABADAS_LEMBRADAS = 100;

export interface Sessoes {
  readonly aplicar: (sessao: JocaOverlaySession, origem: Origem) => "aplicada" | "antiga";
  /** O botão carregado, ou `undefined` se a sessão já não existe ou não oferece essa ação. */
  readonly agir: (pedido: JocaOverlayAction) => JocaOverlayState | undefined;
  readonly acabar: (sessionId: string) => void;
  readonly acabarDe: (origem: Origem) => void;
  readonly lista: () => ReadonlyArray<JocaOverlaySession>;
  /** A página tem uma sessão aberta: está a gravar ou a conversar. */
  readonly temDaPagina: () => boolean;
  /** Há uma linha a ser reescrita, por isso a janela precisa do teclado. */
  readonly aEscrever: () => boolean;
  /** O formulário desapareceu com a janela: devolve o cancelamento a quem estava a ser reescrito. */
  readonly largarEscrita: () => ReadonlyArray<JocaOverlayState>;
  readonly revisao: (sessionId: string) => number;
}

const estadoDe = (sessao: JocaOverlaySession): JocaOverlayState => ({
  sessionId: sessao.sessionId,
  revision: sessao.revision,
  owner: sessao.owner,
  modes: sessao.modes,
  target: sessao.target,
  paused: sessao.paused,
});

export function criarSessoes(aoMudar: (estado: JocaOverlayState) => void): Sessoes {
  interface Aberta {
    readonly sessao: JocaOverlaySession;
    readonly origem: Origem;
    /** A ação de `edit` enquanto a pessoa escreve, mesmo que a vista já não a traga. */
    readonly escrita: string | undefined;
  }
  const abertas = new Map<string, Aberta>();
  // Um pedido atrasado não reabre o que já acabou.
  const acabadas = new Map<string, number>();
  // A página vê os ids de todas as linhas: não pode tomar o de uma do processo principal.
  const doPrincipal = new Set<string>();

  const revisao = (sessionId: string) =>
    abertas.get(sessionId)?.sessao.revision ?? acabadas.get(sessionId) ?? -1;

  const fechar = (sessao: JocaOverlaySession) => {
    abertas.delete(sessao.sessionId);
    acabadas.delete(sessao.sessionId);
    acabadas.set(sessao.sessionId, sessao.revision);
    if (acabadas.size > ACABADAS_LEMBRADAS) {
      for (const maisAntiga of acabadas.keys()) {
        acabadas.delete(maisAntiga);
        break;
      }
    }
    aoMudar({ ...estadoDe(sessao), modes: [] });
  };

  const acabar = (sessionId: string) => {
    const aberta = abertas.get(sessionId);
    if (aberta !== undefined) fechar(aberta.sessao);
  };

  return {
    aplicar: (sessao, origem) => {
      if (origem === "principal") doPrincipal.add(sessao.sessionId);
      else if (doPrincipal.has(sessao.sessionId)) return "antiga";
      if (sessao.revision <= revisao(sessao.sessionId)) return "antiga";
      if (sessao.modes.length === 0) fechar(sessao);
      else {
        const escrita = abertas.get(sessao.sessionId)?.escrita;
        abertas.set(sessao.sessionId, { sessao, origem, escrita });
        aoMudar(estadoDe(sessao));
      }
      return "aplicada";
    },
    agir: ({ sessionId, action, text }) => {
      const aberta = abertas.get(sessionId);
      if (aberta === undefined) return undefined;
      const { sessao, escrita } = aberta;
      const pedido = { ...estadoDe(sessao), action };
      if (sessao.view.buttons?.some((botao) => botao.action === action)) return pedido;
      const { edit } = sessao.view;
      if (edit !== undefined && action === `${edit.action}:start`) {
        abertas.set(sessionId, { ...aberta, escrita: edit.action });
        return pedido;
      }
      if (escrita === undefined || (action !== escrita && action !== `${escrita}:cancel`)) {
        return undefined;
      }
      abertas.set(sessionId, { ...aberta, escrita: undefined });
      return action === escrita ? { ...pedido, text: text ?? "" } : pedido;
    },
    acabar,
    acabarDe: (origem) => {
      for (const [sessionId, aberta] of abertas) if (aberta.origem === origem) acabar(sessionId);
    },
    lista: () => [...abertas.values()].map(({ sessao }) => sessao),
    temDaPagina: () => [...abertas.values()].some(({ origem }) => origem === "pagina"),
    aEscrever: () => [...abertas.values()].some(({ escrita }) => escrita !== undefined),
    largarEscrita: () =>
      [...abertas].flatMap(([sessionId, aberta]) => {
        if (aberta.escrita === undefined) return [];
        abertas.set(sessionId, { ...aberta, escrita: undefined });
        return [{ ...estadoDe(aberta.sessao), action: `${aberta.escrita}:cancel` }];
      }),
    revisao,
  };
}
