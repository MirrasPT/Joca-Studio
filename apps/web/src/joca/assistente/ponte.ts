// Joca Studio — ASSIST, JOCA-OLHO: a janela flutuante do JOCA pela ponte `jocaDesktop` (só na app de computador;
// na web e no telemóvel `ponteDoAssistente()` é `undefined` e nada aparece). O processo principal é
// `apps/desktop/src/joca/assistente/janela.ts`; a ponte não é tipada nos contratos, lê-se com `unknown`.

/** environmentId null = a máquina onde vive o JOCA (como `JocaNotice.target` e `JocaWorker`). */
export type AlvoNaPrincipal =
  | { readonly tipo: "chat" }
  | { readonly tipo: "avisos"; readonly aba: "avisos" | "atividade" }
  | { readonly tipo: "memoria" }
  | { readonly tipo: "fio"; readonly environmentId: string | null; readonly threadId: string };

export type IdDoMenu = "abrirChat" | "avisos" | "atividade" | "memoria";

export interface Disposicao {
  readonly lado: "esquerda" | "direita";
  readonly vertical: "cima" | "baixo";
}

export interface AtalhoDoJoca {
  readonly accelerator: string;
  readonly registered: boolean;
  /** Há janela do JOCA e já se tentou registar a tecla; sem isto, `registered: false` não é «ocupada». */
  readonly janela: boolean;
  readonly platform: "win32" | "darwin" | "linux";
}

export interface JocaAssistantBridge {
  /** Janela principal: liga ou desliga a janela flutuante e levanta o pedido «abrir» pendente. */
  readonly syncAssistantWindow: (enabled: boolean) => Promise<unknown>;
  /** Janela do JOCA: o tamanho do conteúdo; a primeira chamada é também o «estou pronta». */
  readonly setAssistantLayout: (input: {
    readonly width: number;
    readonly height: number;
    readonly aberto: boolean;
  }) => Promise<unknown>;
  readonly dragAssistantWindow: (
    phase: "start" | "move" | "end",
    dx: number,
    dy: number,
  ) => Promise<unknown>;
  readonly setAssistantMouseThrough: (atravessar: boolean) => Promise<unknown>;
  readonly showAssistantMenu: (
    items: ReadonlyArray<{
      readonly id: IdDoMenu;
      readonly label: string;
      readonly enabled: boolean;
    }>,
  ) => Promise<unknown>;
  readonly openAssistantInMain: (alvo?: AlvoNaPrincipal) => Promise<unknown>;
  readonly onAssistantOpenRequested: (listener: () => void) => () => void;
  readonly onAssistantTalk: (listener: () => void) => () => void;
  readonly readAssistantHotkey: () => Promise<unknown>;
}

const METODOS = [
  "syncAssistantWindow",
  "setAssistantLayout",
  "dragAssistantWindow",
  "setAssistantMouseThrough",
  "showAssistantMenu",
  "openAssistantInMain",
  "onAssistantOpenRequested",
  "onAssistantTalk",
  "readAssistantHotkey",
] as const satisfies ReadonlyArray<keyof JocaAssistantBridge>;

export function ponteDoAssistente(): JocaAssistantBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { jocaDesktop?: Record<string, unknown> }).jocaDesktop;
  if (candidate === undefined || candidate === null) return undefined;
  return METODOS.every((nome) => typeof candidate[nome] === "function")
    ? (candidate as unknown as JocaAssistantBridge)
    : undefined;
}

function objeto(valor: unknown): Record<string, unknown> | null {
  return typeof valor === "object" && valor !== null ? (valor as Record<string, unknown>) : null;
}

const id = (valor: unknown): valor is string =>
  typeof valor === "string" && valor.length >= 1 && valor.length <= 200;

function alvoValido(valor: unknown): AlvoNaPrincipal | null {
  const alvo = objeto(valor);
  switch (alvo?.tipo) {
    case "chat":
      return { tipo: "chat" };
    case "memoria":
      return { tipo: "memoria" };
    case "avisos":
      return alvo.aba === "avisos" || alvo.aba === "atividade"
        ? { tipo: "avisos", aba: alvo.aba }
        : null;
    case "fio":
      return (alvo.environmentId === null || id(alvo.environmentId)) && id(alvo.threadId)
        ? { tipo: "fio", environmentId: alvo.environmentId, threadId: alvo.threadId }
        : null;
    default:
      return null;
  }
}

/** O resultado de `syncAssistantWindow`: o que abrir na janela principal (`openChat` sem `alvo` = o chat). */
export function lerAlvo(valor: unknown): AlvoNaPrincipal | null {
  const resultado = objeto(valor);
  if (resultado === null) return null;
  const alvo = alvoValido(resultado.alvo);
  if (alvo !== null) return alvo;
  return resultado.openChat === true ? { tipo: "chat" } : null;
}

export function lerDisposicao(valor: unknown): Disposicao | null {
  const resultado = objeto(valor);
  const lado = resultado?.lado;
  const vertical = resultado?.vertical;
  return (lado === "esquerda" || lado === "direita") &&
    (vertical === "cima" || vertical === "baixo")
    ? { lado, vertical }
    : null;
}

export function lerAtalho(valor: unknown): AtalhoDoJoca | null {
  const resultado = objeto(valor);
  const platform = resultado?.platform;
  return typeof resultado?.accelerator === "string" &&
    typeof resultado.registered === "boolean" &&
    typeof resultado.janela === "boolean" &&
    (platform === "win32" || platform === "darwin" || platform === "linux")
    ? {
        accelerator: resultado.accelerator,
        registered: resultado.registered,
        janela: resultado.janela,
        platform,
      }
    : null;
}

/** O que as Definições dizem da tecla: «ocupada» só quando o registo falhou mesmo. */
export function estadoDaTecla(atalho: AtalhoDoJoca | null): "livre" | "ocupada" | null {
  if (atalho === null || !atalho.janela) return null;
  return atalho.registered ? "livre" : "ocupada";
}

// A principal acabou de sincronizar a janela do JOCA (abrir já registou a tecla): quem mostra a tecla relê-a.
const aoSincronizar = new Set<() => void>();

export function ouvirSincronizacao(ouvinte: () => void): () => void {
  aoSincronizar.add(ouvinte);
  return () => void aoSincronizar.delete(ouvinte);
}

export function avisarSincronizacao(): void {
  for (const ouvinte of aoSincronizar) ouvinte();
}

export function lerEscolhaDoMenu(valor: unknown): IdDoMenu | null {
  const escolha = objeto(valor)?.id;
  return escolha === "abrirChat" ||
    escolha === "avisos" ||
    escolha === "atividade" ||
    escolha === "memoria"
    ? escolha
    : null;
}

/** Uma chamada à ponte que falha fica no registo com o nome dela, nunca em silêncio. */
export function falhaDaPonte(nome: string): (erro: unknown) => void {
  return (erro) => console.error(`[joca-assistente] ${nome} failed`, erro);
}
