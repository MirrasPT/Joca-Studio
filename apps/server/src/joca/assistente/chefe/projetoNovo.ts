// JOCA: JOCA-V2 — onde `joca_project_create` pode criar um projeto novo: a pasta mãe mais usada
// pelos projetos do dono e as pastas que nunca recebem um (sistema, raiz, pastas da app). Puro.

const normal = (caminho: string) => caminho.replace(/\\/g, "/").replace(/\/+$/, "");
const chave = (caminho: string) => normal(caminho).toLowerCase();
const dentroDe = (alvo: string, base: string) => alvo === base || alvo.startsWith(`${base}/`);

const paiDe = (caminho: string): string | null => {
  const limpo = normal(caminho);
  const i = limpo.lastIndexOf("/");
  return i <= 0 || /^[A-Za-z]:$/.test(limpo.slice(0, i)) ? null : limpo.slice(0, i);
};

/** The parent folder most of the owner's projects share, outside `excluir`; null without one. */
export function pastaMaeFrequente(
  raizes: ReadonlyArray<string>,
  excluir: ReadonlyArray<string>,
): string | null {
  const fora = excluir.map(chave);
  const contas = new Map<string, { readonly pasta: string; n: number }>();
  for (const raiz of raizes) {
    const pai = paiDe(raiz);
    if (pai === null || fora.some((base) => dentroDe(chave(pai), base))) continue;
    const conta = contas.get(chave(pai)) ?? { pasta: pai, n: 0 };
    conta.n += 1;
    contas.set(chave(pai), conta);
  }
  let melhor: { readonly pasta: string; n: number } | null = null;
  for (const conta of contas.values()) if (melhor === null || conta.n > melhor.n) melhor = conta;
  return melhor?.pasta ?? null;
}

const SISTEMA = [
  /^[a-z]:\/(windows|program files|program files \(x86\)|programdata|\$recycle\.bin)(\/|$)/,
  /^\/(bin|boot|dev|etc|lib|lib64|proc|sbin|sys|usr|var|system|library|applications|private|opt)(\/|$)/,
];

/** A drive or filesystem root, the home folder itself, its hidden or AppData folders, a system folder, or one of `proprias`. */
export function pastaProibida(
  alvo: string,
  casa: string,
  proprias: ReadonlyArray<string>,
): boolean {
  const a = chave(alvo);
  const home = chave(casa);
  if (a === "" || /^[a-z]:$/.test(a) || a === home) return true;
  if (dentroDe(a, `${home}/appdata`) || a.startsWith(`${home}/.`)) return true;
  if (SISTEMA.some((padrao) => padrao.test(a))) return true;
  return proprias.some((pasta) => dentroDe(a, chave(pasta)));
}
