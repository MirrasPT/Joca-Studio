// JOCA: USO — o resumo do registo local por período: mais usadas, nunca usadas e com mais erros.
// Puro (sem Effect nem disco) para o comando `cli.ts` correr com o Node sem instalar nada.

export interface LinhaDoRegisto {
  readonly t: string;
  readonly tipo: "ferramenta" | "interface";
  readonly nome: string;
  readonly origem: string;
  readonly provider?: string;
  readonly ok: boolean;
  readonly erro?: string;
  readonly ms?: number;
}

export interface UsoDeUmaParte {
  readonly tipo: "ferramenta" | "interface";
  readonly nome: string;
  readonly total: number;
  readonly erros: number;
  readonly msMediana: number | null;
  readonly porOrigem: Readonly<Record<string, number>>;
  readonly porProvider: Readonly<Record<string, number>>;
  readonly errosPorEtiqueta: Readonly<Record<string, number>>;
  readonly ultima: string;
}

export interface ResumoDoUso {
  readonly desde: string;
  readonly ate: string;
  readonly totalDeEventos: number;
  readonly maisUsadas: ReadonlyArray<UsoDeUmaParte>;
  readonly nuncaUsadas: ReadonlyArray<{ readonly tipo: string; readonly nome: string }>;
  readonly maisErros: ReadonlyArray<UsoDeUmaParte>;
}

/**
 * As partes da interface que a web regista (`apps/web/src/joca/uso/`), para o resumo dizer quais
 * nunca se abriram. Os modelos de rota que faltarem aqui aparecem na mesma nas mais usadas.
 */
const PARTES_DA_INTERFACE: ReadonlyArray<string> = [
  "painel:preview",
  "painel:files",
  "painel:file",
  "painel:diff",
  "painel:terminal",
  "painel:device",
  "painel:pull-request",
  "painel:pull-requests",
  "painel:issue",
  "painel:subagents",
  "painel:thread",
  "painel:linked-thread",
  "painel:workflow-run",
  "joca:voz-live",
  "rota:/_chat/archive",
  "rota:/_chat/issues",
  "rota:/_chat/new",
  "rota:/_chat/pull-requests",
  "rota:/_chat/usage",
  "rota:/_chat/workflows",
  "rota:/_chat/settings/about",
  "rota:/_chat/settings/access",
  "rota:/_chat/settings/appearance",
  "rota:/_chat/settings/archived",
  "rota:/_chat/settings/auto-settle",
  "rota:/_chat/settings/beta",
  "rota:/_chat/settings/browser",
  "rota:/_chat/settings/chat",
  "rota:/_chat/settings/conexoes",
  "rota:/_chat/settings/connections",
  "rota:/_chat/settings/devices",
  "rota:/_chat/settings/diagnostics",
  "rota:/_chat/settings/diffs",
  "rota:/_chat/settings/general",
  "rota:/_chat/settings/integrations",
  "rota:/_chat/settings/joca",
  "rota:/_chat/settings/joca-memory",
  "rota:/_chat/settings/joca-proactivity",
  "rota:/_chat/settings/joca-rules",
  "rota:/_chat/settings/keybindings",
  "rota:/_chat/settings/labs",
  "rota:/_chat/settings/maintenance",
  "rota:/_chat/settings/open-source-licenses",
  "rota:/_chat/settings/passwords",
  "rota:/_chat/settings/projects",
  "rota:/_chat/settings/providers",
  "rota:/_chat/settings/scheduled-tasks",
  "rota:/_chat/settings/secrets",
  "rota:/_chat/settings/snap-shot",
  "rota:/_chat/settings/source-control",
  "rota:/_chat/settings/storage",
  "rota:/_chat/settings/threads",
  "rota:/_chat/settings/tools",
  "rota:/_chat/settings/voice",
  "rota:/_chat/settings/worktrees",
];

/** Linhas JSON válidas; as partidas (uma escrita a meio) ficam de fora. */
export const lerLinhas = (texto: string): ReadonlyArray<LinhaDoRegisto> => {
  const linhas: LinhaDoRegisto[] = [];
  for (const linha of texto.split("\n")) {
    if (linha.trim() === "") continue;
    try {
      const valor = JSON.parse(linha) as Partial<LinhaDoRegisto>;
      if (
        typeof valor.t === "string" &&
        (valor.tipo === "ferramenta" || valor.tipo === "interface") &&
        typeof valor.nome === "string" &&
        typeof valor.ok === "boolean"
      ) {
        linhas.push(valor as LinhaDoRegisto);
      }
    } catch {
      // Uma linha a meio de escrever; a seguinte conta.
    }
  }
  return linhas;
};

const mediana = (valores: ReadonlyArray<number>): number | null => {
  if (valores.length === 0) return null;
  const ordenados = valores.toSorted((a, b) => a - b);
  const meio = Math.floor(ordenados.length / 2);
  return ordenados.length % 2 === 1
    ? ordenados[meio]!
    : Math.round((ordenados[meio - 1]! + ordenados[meio]!) / 2);
};

const somar = (contagem: Record<string, number>, chave: string | undefined) => {
  if (chave !== undefined) contagem[chave] = (contagem[chave] ?? 0) + 1;
};

export const resumirUso = (input: {
  readonly linhas: ReadonlyArray<LinhaDoRegisto>;
  readonly desde: string;
  readonly ate: string;
  readonly ferramentasConhecidas: ReadonlyArray<string>;
  readonly partesDaInterface?: ReadonlyArray<string>;
}): ResumoDoUso => {
  const grupos = new Map<
    string,
    {
      tipo: LinhaDoRegisto["tipo"];
      nome: string;
      linhas: LinhaDoRegisto[];
    }
  >();
  let total = 0;
  for (const linha of input.linhas) {
    if (linha.t < input.desde || linha.t >= input.ate) continue;
    total += 1;
    const chave = `${linha.tipo}\u0000${linha.nome}`;
    const grupo = grupos.get(chave) ?? { tipo: linha.tipo, nome: linha.nome, linhas: [] };
    grupo.linhas.push(linha);
    grupos.set(chave, grupo);
  }
  const partes: UsoDeUmaParte[] = [...grupos.values()].map((grupo) => {
    const porOrigem: Record<string, number> = {};
    const porProvider: Record<string, number> = {};
    const errosPorEtiqueta: Record<string, number> = {};
    let erros = 0;
    let ultima = "";
    for (const linha of grupo.linhas) {
      somar(porOrigem, linha.origem);
      somar(porProvider, linha.provider);
      if (!linha.ok) {
        erros += 1;
        somar(errosPorEtiqueta, linha.erro ?? "erro");
      }
      if (linha.t > ultima) ultima = linha.t;
    }
    return {
      tipo: grupo.tipo,
      nome: grupo.nome,
      total: grupo.linhas.length,
      erros,
      msMediana: mediana(
        grupo.linhas.flatMap((linha) => (linha.ms === undefined ? [] : [linha.ms])),
      ),
      porOrigem,
      porProvider,
      errosPorEtiqueta,
      ultima,
    };
  });
  const usadas = new Set(partes.map((parte) => `${parte.tipo}\u0000${parte.nome}`));
  const nuncaUsadas = [
    ...input.ferramentasConhecidas.map((nome) => ({ tipo: "ferramenta", nome })),
    ...(input.partesDaInterface ?? PARTES_DA_INTERFACE).map((nome) => ({
      tipo: "interface",
      nome,
    })),
  ]
    .filter((parte) => !usadas.has(`${parte.tipo}\u0000${parte.nome}`))
    .toSorted((a, b) => a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome));
  return {
    desde: input.desde,
    ate: input.ate,
    totalDeEventos: total,
    maisUsadas: partes.toSorted((a, b) => b.total - a.total || a.nome.localeCompare(b.nome)),
    nuncaUsadas,
    maisErros: partes
      .filter((parte) => parte.erros > 0)
      .toSorted((a, b) => b.erros - a.erros || b.total - a.total || a.nome.localeCompare(b.nome)),
  };
};

const contagens = (registo: Readonly<Record<string, number>>): string =>
  Object.entries(registo)
    .toSorted((a, b) => b[1] - a[1])
    .map(([chave, n]) => `${chave} ${n}`)
    .join(", ");

export const textoDoResumo = (resumo: ResumoDoUso, limite = 25): string => {
  const linhas = [
    `Uso do Joca Studio de ${resumo.desde.slice(0, 10)} a ${resumo.ate.slice(0, 10)} (${resumo.totalDeEventos} registos)`,
    "",
    "Mais usadas:",
    ...resumo.maisUsadas
      .slice(0, limite)
      .map(
        (p) =>
          `  ${String(p.total).padStart(5)}  ${p.tipo === "ferramenta" ? "F" : "I"} ${p.nome}  [${contagens(p.porOrigem)}]${p.erros > 0 ? `  erros ${p.erros}` : ""}${p.msMediana === null ? "" : `  ~${p.msMediana} ms`}`,
      ),
    "",
    `Com mais erros:${resumo.maisErros.length === 0 ? " nenhuma" : ""}`,
    ...resumo.maisErros
      .slice(0, limite)
      .map(
        (p) =>
          `  ${String(p.erros).padStart(5)}/${p.total}  ${p.nome}  [${contagens(p.errosPorEtiqueta)}]`,
      ),
    "",
    `Nunca usadas (${resumo.nuncaUsadas.length}):`,
    ...resumo.nuncaUsadas.map((p) => `  ${p.tipo === "ferramenta" ? "F" : "I"} ${p.nome}`),
  ];
  return `${linhas.join("\n")}\n`;
};

const escapar = (texto: string): string =>
  texto.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const htmlDoResumo = (resumo: ResumoDoUso): string => {
  const linha = (celulas: ReadonlyArray<string | number>) =>
    `<tr>${celulas.map((c) => `<td>${escapar(String(c))}</td>`).join("")}</tr>`;
  const tabela = (cabecalho: ReadonlyArray<string>, corpo: ReadonlyArray<string>) =>
    corpo.length === 0
      ? "<p>Nenhuma.</p>"
      : `<table><thead><tr>${cabecalho.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>${corpo.join("")}</tbody></table>`;
  const tipo = (t: string) => (t === "ferramenta" ? "Ferramenta" : "Interface");
  return `<!DOCTYPE html>
<html lang="pt-PT"><head><meta charset="utf-8"><title>Uso do Joca Studio</title>
<style>
body{font:15px/1.5 Inter,system-ui,sans-serif;margin:32px auto;max-width:1040px;padding:0 20px;color:#151515;background:#fafafa}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}p.sub{color:#666;margin:0 0 16px}
table{border-collapse:collapse;width:100%;background:#fff}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid #e6e6e6;font-variant-numeric:tabular-nums}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:#666}
</style></head><body>
<h1>Uso do Joca Studio</h1>
<p class="sub">${escapar(resumo.desde.slice(0, 10))} a ${escapar(resumo.ate.slice(0, 10))} · ${resumo.totalDeEventos} registos · só nesta máquina</p>
<h2>Mais usadas</h2>
${tabela(
  ["Usos", "Tipo", "Nome", "Quem", "Fornecedor", "Erros", "Mediana"],
  resumo.maisUsadas.map((p) =>
    linha([
      p.total,
      tipo(p.tipo),
      p.nome,
      contagens(p.porOrigem),
      contagens(p.porProvider),
      p.erros,
      p.msMediana === null ? "" : `${p.msMediana} ms`,
    ]),
  ),
)}
<h2>Com mais erros</h2>
${tabela(
  ["Erros", "Usos", "Nome", "Etiquetas"],
  resumo.maisErros.map((p) => linha([p.erros, p.total, p.nome, contagens(p.errosPorEtiqueta)])),
)}
<h2>Nunca usadas</h2>
${tabela(
  ["Tipo", "Nome"],
  resumo.nuncaUsadas.map((p) => linha([tipo(p.tipo), p.nome])),
)}
</body></html>
`;
};
