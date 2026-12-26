// Joca Studio — VOZ-PAUSA: quem pediu a pausa e quando se retoma (lógica pura, sem Electron).
// Um dono por `webContents.id`: pausa quando o conjunto de donos passa de vazio a não-vazio e
// retoma quando volta a vazio. Pausa e retoma correm numa fila: uma retoma pedida antes de a pausa
// acabar espera por ela e retoma só o que ela pausou. Ninguém fica pausado sem prazo (Lei 1).
import type { Pausa } from "./tipos.ts";

export interface DependenciasControlo {
  readonly pausar: () => Promise<Pausa>;
  /** Devolve o cancelar. */
  readonly agendar: (ms: number, fn: () => void) => () => void;
  /** 15 * 60_000 no processo principal. */
  readonly prazoMaximoMs: number;
  readonly avisar: (motivo: string, erro?: unknown) => void;
  /** Guarda o estado para as Definições. */
  readonly aoPausar?: (pausa: Pausa) => void;
}

export interface ControloPausa {
  /** Síncrono: nunca espera pela pausa nem pela retoma. */
  readonly pedir: (dono: number, ativo: boolean) => void;
  readonly largarDono: (dono: number, motivo: string) => void;
  readonly largarTodos: (motivo: string) => void;
  /** Para os testes drenarem a fila. */
  readonly ocioso: () => Promise<void>;
}

export function criarControloPausa(deps: DependenciasControlo): ControloPausa {
  const donos = new Set<number>();
  let fila: Promise<void> = Promise.resolve();
  let pausaAtual: Promise<Pausa | null> | undefined;
  let cancelarPrazo: (() => void) | undefined;

  const comecar = (): void => {
    const pausa = fila
      .then(() => deps.pausar())
      .then(
        (feita) => {
          try {
            deps.aoPausar?.(feita);
          } catch (erro) {
            deps.avisar("status-failed", erro);
          }
          return feita;
        },
        (erro: unknown) => {
          deps.avisar("pause-failed", erro);
          return null;
        },
      );
    pausaAtual = pausa;
    fila = pausa.then(() => undefined);
    cancelarPrazo = deps.agendar(deps.prazoMaximoMs, () => largarTodos("timeout"));
  };

  const acabar = (motivo: string): void => {
    cancelarPrazo?.();
    cancelarPrazo = undefined;
    const pausa = pausaAtual;
    pausaAtual = undefined;
    fila = fila
      .then(async () => {
        const feita = await pausa;
        if (feita) await feita.retomar();
      })
      .catch((erro: unknown) => deps.avisar(`resume-failed (${motivo})`, erro));
  };

  const largarDono = (dono: number, motivo: string): void => {
    if (donos.delete(dono) && donos.size === 0) acabar(motivo);
  };

  const largarTodos = (motivo: string): void => {
    if (donos.size === 0) return;
    donos.clear();
    acabar(motivo);
  };

  const pedir = (dono: number, ativo: boolean): void => {
    if (!ativo) return largarDono(dono, "stopped");
    if (donos.has(dono)) return;
    donos.add(dono);
    if (donos.size === 1) comecar();
  };

  const ocioso = async (): Promise<void> => {
    let vista: Promise<void>;
    do {
      vista = fila;
      await vista;
    } while (vista !== fila);
  };

  return { pedir, largarDono, largarTodos, ocioso };
}
