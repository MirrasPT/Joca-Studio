// Joca Studio (M-ATUAL): versões do telemóvel. Lógica pura, partilhada pelo `app.config.ts` (versionCode)
// e pelo ecrã «Atualizações». Contrato com o desktop: o repo público de `jocaVersoes.ts`, uma release por
// versão com a tag `v<versão>`, o APK `Joca-Studio-<v>-android-arm64.apk` e ao lado o `.sha256` (só o hash).
import { URL_DESCARREGAR, URL_ULTIMA_VERSAO } from "@t3tools/shared/jocaVersoes";

export const URL_VERSOES = URL_ULTIMA_VERSAO;

/** Versão de um build sem `JOCA_VERSAO` (desenvolvimento): mais antiga do que qualquer release. */
export const VERSAO_SEM_RELEASE = "0.0.0";

interface Versao {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

const SEMVER = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function lerVersao(texto: string): Versao | null {
  const m = SEMVER.exec(texto.trim());
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) } : null;
}

function compararVersoes(a: Versao, b: Versao): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** `versionCode` = major*10000 + minor*100 + patch. Minor e patch até 99, para nunca descer. */
export function versionCodeDe(versao: string): number {
  const v = lerVersao(versao);
  if (!v || versao.startsWith("v")) {
    throw new Error(`JOCA_VERSAO tem de ser x.y.z (ex.: 1.0.0); recebi «${versao}».`);
  }
  if (v.minor > 99 || v.patch > 99) {
    throw new Error(
      `JOCA_VERSAO ${versao}: minor e patch vão até 99 (versionCode = M*10000+m*100+p).`,
    );
  }
  const codigo = v.major * 10000 + v.minor * 100 + v.patch;
  // Limite do Android para versionCode (developer.android.com/studio/publish/versioning).
  if (codigo < 1 || codigo > 2_100_000_000) {
    throw new Error(`JOCA_VERSAO ${versao} dá o versionCode ${codigo}, fora de 1…2100000000.`);
  }
  return codigo;
}

export const nomeDoApk = (versao: string) => `Joca-Studio-${versao}-android-arm64.apk`;

/** Conteúdo do `.sha256`: só o hash em hexadecimal (64 carateres); devolve-o em minúsculas. */
export function lerSha256(texto: string): string | null {
  const hash = texto.trim().toLowerCase();
  return /^[0-9a-f]{64}$/.test(hash) ? hash : null;
}

/** Só ficheiros da release `v<versao>` do nosso repo: nada de outro dono, outra tag, `http` ou caminhos. */
export function urlDoRepo(url: string, versao: string): boolean {
  const prefixo = `${URL_DESCARREGAR}v${versao}/`;
  if (!url.startsWith(prefixo)) return false;
  const nome = url.slice(prefixo.length);
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(nome) && !nome.includes("..");
}

export interface InfoPacote {
  readonly pacote: string;
  readonly versionCode: number;
  /** SHA-256 em hex de cada certificado; vazia = o Android não os deu («desconhecido»). */
  readonly certificados: ReadonlyArray<string>;
}

export type VerificacaoApk =
  | { readonly ok: true }
  | { readonly ok: false; readonly razao: "pacote" | "versao" | "assinatura" };

/** O Android também confere a assinatura ao atualizar: uma lista vazia deixa-lhe a decisão. */
export function verificarApk(apk: InfoPacote, app: InfoPacote): VerificacaoApk {
  if (apk.pacote === "" || apk.pacote !== app.pacote) return { ok: false, razao: "pacote" };
  if (!(apk.versionCode > app.versionCode)) return { ok: false, razao: "versao" };
  if (apk.certificados.length > 0 && app.certificados.length > 0) {
    const conjunto = (lista: ReadonlyArray<string>) => new Set(lista.map((c) => c.toLowerCase()));
    const doApk = conjunto(apk.certificados);
    const daApp = conjunto(app.certificados);
    if (doApk.size !== daApp.size || [...doApk].some((c) => !daApp.has(c))) {
      return { ok: false, razao: "assinatura" };
    }
  }
  return { ok: true };
}

export type Avaliacao =
  | { readonly tipo: "atual"; readonly versao: string }
  | {
      readonly tipo: "disponivel";
      readonly versao: string;
      readonly notas: string;
      readonly apkUrl: string;
      readonly apkNome: string;
      readonly sha256Url: string;
    }
  | { readonly tipo: "invalida"; readonly falta: "tag" | "apk" | "sha256" };

const objeto = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/**
 * Lê a resposta de `releases/latest` (JSON de fora: valida tudo) e compara com a versão instalada.
 * Um ficheiro fora do nosso repo conta como em falta, exceto em builds de teste (`qualquerOrigem`).
 */
export function avaliarRelease(
  json: unknown,
  instalada: string,
  { qualquerOrigem = false }: { readonly qualquerOrigem?: boolean } = {},
): Avaliacao {
  const release = objeto(json);
  const tag = typeof release?.tag_name === "string" ? release.tag_name : "";
  const publicada = lerVersao(tag);
  if (!release || !publicada || !tag.startsWith("v")) return { tipo: "invalida", falta: "tag" };
  const versao = tag.slice(1);
  // Instalada ilegível conta como mais antiga: a release válida é sempre oferecida.
  const atual = lerVersao(instalada);
  if (atual && compararVersoes(publicada, atual) <= 0) return { tipo: "atual", versao };

  const ficheiros = Array.isArray(release.assets) ? release.assets.map(objeto) : [];
  const urlDe = (nome: string) => {
    const ficheiro = ficheiros.find((f) => f?.name === nome);
    const url = ficheiro?.browser_download_url;
    if (typeof url !== "string") return null;
    const aceite = qualquerOrigem ? /^https?:\/\//.test(url) : urlDoRepo(url, versao);
    return aceite ? url : null;
  };
  const apkNome = nomeDoApk(versao);
  const apkUrl = urlDe(apkNome);
  if (!apkUrl) return { tipo: "invalida", falta: "apk" };
  const sha256Url = urlDe(`${apkNome}.sha256`);
  if (!sha256Url) return { tipo: "invalida", falta: "sha256" };
  const notas = typeof release.body === "string" ? release.body.trim() : "";
  return { tipo: "disponivel", versao, notas, apkUrl, apkNome, sha256Url };
}

/** O que o registo diz quando um passo falha, em vez do objeto em JSON. */
export function descreverNoRegisto(erro: {
  readonly tipo: string;
  readonly estado?: number;
  readonly falta?: string;
  readonly razao?: string;
  readonly mensagem?: string;
}): string {
  switch (erro.tipo) {
    case "rede":
      return "sem ligação";
    case "http":
      return `o servidor respondeu ${erro.estado}`;
    case "sem-release":
      return "ainda não há nenhuma versão publicada";
    case "invalida":
      return `a versão publicada está incompleta (falta: ${erro.falta})`;
    case "sha256-ilegivel":
      return "não se conseguiu ler a soma de verificação";
    case "sha256-diferente":
      return "o ficheiro descarregado não confere com o publicado";
    case "download":
      return "o download falhou";
    case "parado":
      return "o download parou";
    case "cancelado":
      return "cancelado";
    case "apk-recusado":
      return `o APK foi recusado (${erro.razao})`;
    case "instalador":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- a line of the updater log, written in Portuguese like the rest of it
      return "o instalador do Android falhou";
    case "android-recusou":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- a line of the updater log, written in Portuguese like the rest of it
      return `o Android recusou: ${erro.mensagem}`;
    default:
      return erro.tipo;
  }
}
