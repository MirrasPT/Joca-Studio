// Joca Studio — «Dizer que algo falhou». Só entram factos da app e o que a pessoa escrever: nunca o
// texto dos chats, registos, contas ou nomes. Tudo passa pelo mesmo crivo do feedback (segredos,
// palavras-passe em ligações, emails e caminhos), e a pessoa vê o texto final antes de o guardar.
import { PROVIDER_DISPLAY_NAMES, type ServerConfig } from "@t3tools/contracts";
import { scrubFeedbackText } from "@t3tools/shared/telemetryScrub";
import { mSource, msg, type M } from "gt-i18n";

export const PARTES_DO_RELATORIO = ["app", "computador", "agentes"] as const;
export type ParteDoRelatorio = (typeof PARTES_DO_RELATORIO)[number];

export interface DadosDoRelatorio {
  readonly descricao: string;
  readonly app: {
    readonly versao: string;
    readonly onde: string;
    readonly aparelho: string;
    readonly lingua: string;
  };
  /** `null` quando não há computador ligado. */
  readonly computador: ServerConfig | null;
}

const MAXIMO = 4_000;
const limpar = (texto: string) => scrubFeedbackText(texto, [], MAXIMO).text.trim();

type Linhas = (dados: DadosDoRelatorio, resolve: M) => ReadonlyArray<string>;

const ESTADOS = {
  ready: msg("Ready to use"),
  warning: msg("Needs attention"),
  error: msg("Not working"),
  disabled: msg("Turned off"),
};

const linhasDe: Record<ParteDoRelatorio, Linhas> = {
  app: ({ app }, resolve) => [
    resolve(msg`Version: ${{ version: app.versao }}`),
    resolve(msg`Running on: ${{ place: app.onde }}`),
    resolve(msg`Device: ${{ device: app.aparelho }}`),
    // Its own context: a code block says the same English about a programming language.
    resolve(
      msg({ context: "report line, the app's language" })`Language: ${{ language: app.lingua }}`,
    ),
  ],
  computador: ({ computador }, resolve) =>
    computador === null
      ? [resolve(msg("Not connected"))]
      : [
          resolve(msg`Version: ${{ version: computador.environment.serverVersion }}`),
          resolve(
            msg`System: ${{ system: `${computador.environment.platform.os} ${computador.environment.platform.arch}` }}`,
          ),
        ],
  // O nome do `driver` e não o que a pessoa deu à conta, que pode dizer quem é.
  agentes: ({ computador }, resolve) =>
    (computador?.providers ?? [])
      .filter((agente) => agente.enabled && agente.installed)
      .map((agente) => {
        const versao = agente.version === null ? "" : ` ${agente.version}`;
        const nome = PROVIDER_DISPLAY_NAMES[agente.driver] ?? agente.driver;
        const estado = `${nome}${versao}: ${resolve(ESTADOS[agente.status])}`;
        if (agente.status === "ready" || agente.message === undefined) return estado;
        // Numa linha: o crivo corta o resto da linha a partir de um caminho.
        const mensagem = agente.message.replaceAll(/\s+/gu, " ");
        return `${estado} (${mensagem.length > 300 ? `${mensagem.slice(0, 300)}…` : mensagem})`;
      }),
};

const TITULOS = {
  app: msg("App"),
  computador: msg("Computer"),
  agentes: msg("Agents"),
} satisfies Record<ParteDoRelatorio, string>;

/**
 * O texto inteiro que se guarda ou copia, só com as partes escolhidas, na língua da app: é a pessoa que
 * o revê antes de o entregar.
 */
export function montarRelatorio(
  dados: DadosDoRelatorio,
  partes: ReadonlySet<ParteDoRelatorio>,
  data: string,
  resolve: M = mSource,
): string {
  const blocos = [resolve(msg`Joca Studio report, ${{ date: data }}`)];
  const descricao = limpar(dados.descricao);
  if (descricao) blocos.push(`${resolve(msg("What happened"))}\n${descricao}`);
  for (const parte of PARTES_DO_RELATORIO) {
    if (!partes.has(parte)) continue;
    const linhas = linhasDe[parte](dados, resolve).map(limpar);
    blocos.push(`${resolve(TITULOS[parte])}\n${linhas.join("\n") || resolve(msg("None"))}`);
  }
  return `${blocos.join("\n\n")}\n`;
}
