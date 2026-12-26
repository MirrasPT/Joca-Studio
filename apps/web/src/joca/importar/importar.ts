/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — U3: o «Import from» escolhe o que traz do outro browser: cookies (fluxo do T3),
// marcadores, histórico de 90 dias e palavras-passe (ponte `jocaDesktop`, só na app de computador).
// Das palavras-passe só chegam contagens: os valores ficam no processo principal (cofre).
import type { BrowserImportFailureReason, BrowserImportSourceId } from "@t3tools/contracts";

import type { ImportOutcome } from "~/components/settings/browserImportWizard.logic";
import { getLocale } from "gt-react";
import { textoDoErro } from "~/joca/cofre/textos";

export type TipoImportacao = "cookies" | "bookmarks" | "history" | "passwords";
export type EscolhaImportacao = Readonly<Record<TipoImportacao, boolean>>;

/** Por omissão vem tudo (decisão do dono, 17 nov). */
export const ESCOLHA_INICIAL: EscolhaImportacao = {
  cookies: true,
  bookmarks: true,
  history: true,
  passwords: true,
};

/** Porque é que uma palavra-passe ficou de fora (só contagens, nunca valores). */
export interface IgnoradasPorMotivo {
  readonly neverSaved: number;
  readonly noPassword: number;
  readonly notWebsite: number;
  readonly duplicate: number;
  readonly alreadySaved: number;
}

export type ContagemExtra =
  | {
      readonly _tag: "imported";
      readonly imported: number;
      readonly skipped: number;
      readonly updated?: number;
      readonly failed?: number;
      readonly skippedBy?: IgnoradasPorMotivo;
    }
  | { readonly _tag: "failed"; readonly error: string }
  | { readonly _tag: "unsupported" };

export interface ResultadoExtras {
  readonly bookmarks?: ContagemExtra;
  readonly history?: ContagemExtra;
  readonly passwords?: ContagemExtra;
}

type TipoExtra = Exclude<TipoImportacao, "cookies">;
const TIPOS_EXTRA: ReadonlyArray<TipoExtra> = ["bookmarks", "history", "passwords"];
type EscolhaExtras = Readonly<Record<TipoExtra, boolean>>;

export interface PedidoExtras extends EscolhaExtras {
  readonly sourceId: BrowserImportSourceId;
  readonly sourceProfileDirectory: string;
}

interface PonteImportacao {
  readonly importBrowserExtras: (input: PedidoExtras) => Promise<unknown>;
}

function ponte(): PonteImportacao | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { jocaDesktop?: Partial<PonteImportacao> }).jocaDesktop;
  return typeof candidate?.importBrowserExtras === "function"
    ? (candidate as PonteImportacao)
    : undefined;
}

/**
 * O que cada origem consegue dar; espelha os leitores do desktop (`BrowserImport/JocaExtras.ts`):
 * o Safari só tem cookies; o Firefox e o Zen ainda não têm leitor de histórico nem de palavras-passe.
 */
export function tiposSuportados(
  sourceId: BrowserImportSourceId,
  comPonte = ponte() !== undefined,
): EscolhaImportacao {
  const firefox = sourceId === "firefox" || sourceId === "zen";
  return {
    cookies: true,
    bookmarks: comPonte && sourceId !== "safari",
    history: comPonte && sourceId !== "safari" && !firefox,
    passwords: comPonte && sourceId !== "safari" && !firefox,
  };
}

export const escolhaEfetiva = (
  escolha: EscolhaImportacao,
  suportados: EscolhaImportacao,
): EscolhaImportacao => ({
  cookies: escolha.cookies && suportados.cookies,
  bookmarks: escolha.bookmarks && suportados.bookmarks,
  history: escolha.history && suportados.history,
  passwords: escolha.passwords && suportados.passwords,
});

export const algoEscolhido = (escolha: EscolhaImportacao): boolean =>
  escolha.cookies || escolha.bookmarks || escolha.history || escolha.passwords;

const contagemOpcional = (value: unknown) => (typeof value === "number" ? value : undefined);

function lerIgnoradas(raw: unknown): IgnoradasPorMotivo | undefined {
  if (!isRecord(raw)) return undefined;
  const motivos = {
    neverSaved: contagemOpcional(raw.neverSaved),
    noPassword: contagemOpcional(raw.noPassword),
    notWebsite: contagemOpcional(raw.notWebsite),
    duplicate: contagemOpcional(raw.duplicate),
    alreadySaved: contagemOpcional(raw.alreadySaved),
  };
  return Object.values(motivos).every((valor) => valor !== undefined)
    ? (motivos as IgnoradasPorMotivo)
    : undefined;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function lerContagem(raw: unknown): ContagemExtra | undefined {
  if (!isRecord(raw)) return undefined;
  if (raw._tag === "imported" && typeof raw.imported === "number") {
    const updated = contagemOpcional(raw.updated);
    const failed = contagemOpcional(raw.failed);
    const skippedBy = lerIgnoradas(raw.skippedBy);
    return {
      _tag: "imported",
      imported: raw.imported,
      skipped: typeof raw.skipped === "number" ? raw.skipped : 0,
      ...(updated === undefined ? {} : { updated }),
      ...(failed === undefined ? {} : { failed }),
      ...(skippedBy === undefined ? {} : { skippedBy }),
    };
  }
  if (raw._tag === "failed" && typeof raw.error === "string") {
    return { _tag: "failed", error: raw.error };
  }
  if (raw._tag === "unsupported") return { _tag: "unsupported" };
  return undefined;
}

/** Chama o desktop; uma resposta com forma inesperada conta como falha, não como «0 importados». */
export async function importarExtrasPelaPonte(pedido: PedidoExtras): Promise<ResultadoExtras> {
  const api = ponte();
  if (!api) {
    throw new Error("Bookmarks, history and passwords can only be imported in the desktop app.");
  }
  const raw = await api.importBrowserExtras(pedido);
  const ler = (tipo: TipoExtra): ContagemExtra | undefined => {
    if (!pedido[tipo]) return undefined;
    return (
      lerContagem(isRecord(raw) ? raw[tipo] : undefined) ?? {
        _tag: "failed",
        error: "The desktop app sent an unexpected answer.",
      }
    );
  };
  const resultado: { -readonly [T in TipoExtra]?: ContagemExtra } = {};
  for (const tipo of TIPOS_EXTRA) {
    const contagem = ler(tipo);
    if (contagem) resultado[tipo] = contagem;
  }
  return resultado;
}

const mensagemDe = (cause: unknown): string =>
  cause instanceof Error && cause.message.length > 0 ? cause.message : String(cause);

/**
 * Cookies primeiro, pelo fluxo do T3 (perfis, Keychain). Se ficarem bloqueados, nada mais corre:
 * o «Try again» repete o conjunto sem duplicar marcadores. Depois marcadores e histórico; uma falha
 * deles volta com a mensagem e não esconde os cookies que entraram.
 */
export async function importarEscolhidos(input: {
  readonly escolha: EscolhaImportacao;
  readonly importarCookies: () => Promise<ImportOutcome>;
  readonly importarExtras: (tipos: EscolhaExtras) => Promise<ResultadoExtras>;
  readonly motivoDaFalha: (cause: unknown) => BrowserImportFailureReason;
  readonly depoisDosMarcadores: () => Promise<void>;
}): Promise<ImportOutcome> {
  const { escolha } = input;
  const cookies = escolha.cookies ? await input.importarCookies() : undefined;
  if (cookies?.kind === "blocked") return cookies;
  const base = cookies ?? {
    kind: "imported" as const,
    imported: 0,
    skipped: 0,
    skippedDomains: [],
    targetName: "",
  };
  const tipos: EscolhaExtras = {
    bookmarks: escolha.bookmarks,
    history: escolha.history,
    passwords: escolha.passwords,
  };
  if (!TIPOS_EXTRA.some((tipo) => tipos[tipo])) return base;

  let extras: ResultadoExtras;
  try {
    extras = await input.importarExtras(tipos);
  } catch (cause) {
    if (!cookies) return { kind: "blocked", reason: input.motivoDaFalha(cause) };
    const falha: ContagemExtra = { _tag: "failed", error: mensagemDe(cause) };
    extras = Object.fromEntries(
      TIPOS_EXTRA.filter((tipo) => tipos[tipo]).map((tipo) => [tipo, falha]),
    );
  }
  if (extras.bookmarks?._tag === "imported") await input.depoisDosMarcadores();
  return { ...base, joca: { cookies: escolha.cookies, extras } };
}

export interface LinhaResumo {
  readonly tipo: TipoImportacao;
  readonly titulo: string;
  readonly detalhe: string;
  /** Pormenores por baixo do detalhe (palavras-passe: porquê ignoradas, quantas não decifraram). */
  readonly notas?: ReadonlyArray<string>;
  readonly falhou: boolean;
}

const n = (valor: number) => valor.toLocaleString(getLocale());

const contagem = (imported: number, skipped: number): string =>
  skipped > 0 ? `${n(imported)} imported, ${n(skipped)} skipped` : `${n(imported)} imported`;

const TITULOS: Readonly<Record<TipoImportacao, string>> = {
  cookies: "Cookies",
  bookmarks: "Bookmarks",
  history: "History (last 90 days)",
  passwords: "Passwords",
};

/** Frases fixas com números (cada uma tem padrão em `i18n/pt-PT.json`). */
function detalheDasPasswords(extra: Extract<ContagemExtra, { _tag: "imported" }>): {
  readonly detalhe: string;
  readonly notas: ReadonlyArray<string>;
} {
  const notas: Array<string> = [];
  const motivos = extra.skippedBy;
  if (extra.skipped > 0 && motivos) {
    notas.push(
      `Skipped: already saved ${n(motivos.alreadySaved)}, never-save sites ${n(motivos.neverSaved)}, no password ${n(motivos.noPassword)}, not a website ${n(motivos.notWebsite)}, repeated ${n(motivos.duplicate)}`,
    );
  }
  if ((extra.failed ?? 0) > 0) {
    notas.push(`${n(extra.failed ?? 0)} couldn’t be decrypted`);
  }
  return {
    detalhe: `${n(extra.imported)} imported, ${n(extra.updated ?? 0)} updated, ${n(extra.skipped)} skipped`,
    notas,
  };
}

/** Os erros do cofre chegam como `joca-cofre:<motivo>`; o texto do cofre explica-os. */
const erroLegivel = (tipo: TipoExtra, error: string): string =>
  tipo === "passwords" && error.includes("joca-cofre:") ? textoDoErro(new Error(error)) : error;

/** Uma linha por tipo escolhido, com a contagem ou o erro com nome (Lei 1). */
export function linhasDoResumo(
  resultado: {
    readonly imported: number;
    readonly skipped: number;
    readonly joca: { readonly cookies: boolean; readonly extras: ResultadoExtras };
  },
  sourceName: string,
): ReadonlyArray<LinhaResumo> {
  const linhas: Array<LinhaResumo> = [];
  if (resultado.joca.cookies) {
    linhas.push({
      tipo: "cookies",
      titulo: TITULOS.cookies,
      detalhe: contagem(resultado.imported, resultado.skipped),
      falhou: false,
    });
  }
  for (const tipo of TIPOS_EXTRA) {
    const extra = resultado.joca.extras[tipo];
    if (!extra) continue;
    if (tipo === "passwords" && extra._tag === "imported") {
      linhas.push({
        tipo,
        titulo: TITULOS[tipo],
        ...detalheDasPasswords(extra),
        falhou: (extra.failed ?? 0) > 0,
      });
      continue;
    }
    linhas.push({
      tipo,
      titulo: TITULOS[tipo],
      detalhe:
        extra._tag === "imported"
          ? contagem(extra.imported, extra.skipped)
          : extra._tag === "failed"
            ? `Failed: ${erroLegivel(tipo, extra.error)}`
            : `Not available for ${sourceName}`,
      falhou: extra._tag === "failed",
    });
  }
  return linhas;
}
