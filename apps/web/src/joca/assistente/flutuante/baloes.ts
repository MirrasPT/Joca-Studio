// Joca Studio — JOCA-OLHO: a fila dos balões ao lado do olho (pura). Os balões somem sozinhos: um só
// `setTimeout` até à próxima expiração, nada contínuo. Estado e alerta não expiram: saem com a causa.

export type TipoDeBalao = "estado" | "resposta" | "dono" | "alerta" | "resultado";

export interface Balao {
  readonly id: string;
  readonly tipo: TipoDeBalao;
  readonly criadoEm: number;
  readonly expiraEm: number | null;
  readonly texto: string;
  /** O nome em negrito de um balão de estado («**JOCA** a pensar…»). */
  readonly destaque?: string;
  /** O cursor ▍ enquanto o dono fala. */
  readonly vivo?: boolean;
  readonly hora?: string;
  readonly titulo?: string;
  readonly noticeId?: string;
  readonly alvo?: { readonly environmentId: string | null; readonly threadId: string };
}

export const DURACAO_MS = { resposta: 12_000, dono: 4_000, resultado: 20_000 } as const;
export const MAX_VISIVEIS = 3;

const PRIORIDADE: Record<TipoDeBalao, number> = {
  alerta: 0,
  dono: 1,
  resultado: 2,
  resposta: 3,
  estado: 4,
};

/** O mesmo `id` substitui; um `dono` cala as respostas (falar por cima cala o JOCA). */
export function juntar(
  fila: ReadonlyArray<Balao>,
  balao: Balao,
  _agora: number,
): ReadonlyArray<Balao> {
  return [
    ...fila.filter(
      (outro) => outro.id !== balao.id && !(balao.tipo === "dono" && outro.tipo === "resposta"),
    ),
    balao,
  ];
}

export function tirar(fila: ReadonlyArray<Balao>, id: string): ReadonlyArray<Balao> {
  return fila.filter((balao) => balao.id !== id);
}

export function expirar(fila: ReadonlyArray<Balao>, agora: number): ReadonlyArray<Balao> {
  return fila.filter((balao) => balao.expiraEm === null || balao.expiraEm > agora);
}

/** No máximo três, os mais importantes, mostrados pela ordem em que chegaram. */
export function visiveis(fila: ReadonlyArray<Balao>): ReadonlyArray<Balao> {
  return fila
    .toSorted((a, b) => PRIORIDADE[a.tipo] - PRIORIDADE[b.tipo] || b.criadoEm - a.criadoEm)
    .slice(0, MAX_VISIVEIS)
    .toSorted((a, b) => a.criadoEm - b.criadoEm);
}

export function proximaExpiracao(fila: ReadonlyArray<Balao>): number | null {
  let proxima: number | null = null;
  for (const balao of fila) {
    if (balao.expiraEm !== null && (proxima === null || balao.expiraEm < proxima)) {
      proxima = balao.expiraEm;
    }
  }
  return proxima;
}

/** Um balão novo com a duração do tipo dele (estado e alerta ficam até a causa sair). */
export function novoBalao(
  agora: number,
  balao: Omit<Balao, "criadoEm" | "expiraEm"> & { readonly expiraEm?: number | null },
): Balao {
  const duracao =
    balao.tipo === "resposta" || balao.tipo === "dono" || balao.tipo === "resultado"
      ? DURACAO_MS[balao.tipo]
      : null;
  return {
    ...balao,
    criadoEm: agora,
    expiraEm:
      balao.expiraEm !== undefined ? balao.expiraEm : duracao === null ? null : agora + duracao,
  };
}
