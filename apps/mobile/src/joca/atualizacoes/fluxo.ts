// Joca Studio (M-ATUAL, ATUALIZAR): procurar, descarregar e instalar a versão nova do telemóvel. Usado pelo
// Acerca e pelo aviso ao abrir. Cada passo fica no registo; nenhuma função rejeita: as falhas voltam como `Erro`.
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo";

import { jocaTexto_p, jocaTexto_t } from "../i18n/texto";
import { registar } from "./registo";
import {
  avaliarRelease,
  descreverNoRegisto,
  type InfoPacote,
  lerSha256,
  URL_VERSOES,
  type VerificacaoApk,
  verificarApk,
} from "./versoes";

export type Disponivel = Extract<ReturnType<typeof avaliarRelease>, { tipo: "disponivel" }>;

export type Erro =
  | { readonly tipo: "rede" }
  | { readonly tipo: "http"; readonly estado: number }
  | { readonly tipo: "sem-release" }
  | { readonly tipo: "invalida"; readonly falta: "tag" | "apk" | "sha256" }
  | { readonly tipo: "sha256-ilegivel" }
  | { readonly tipo: "download" }
  | { readonly tipo: "parado" }
  | { readonly tipo: "cancelado" }
  | { readonly tipo: "sha256-diferente" }
  | {
      readonly tipo: "apk-recusado";
      readonly razao: Extract<VerificacaoApk, { ok: false }>["razao"];
    }
  | { readonly tipo: "instalador" }
  | { readonly tipo: "android-recusou"; readonly mensagem: string };

export type Resultado<T> =
  | { readonly ok: true; readonly valor: T }
  | { readonly ok: false; readonly erro: Erro };

export interface EstadoInstalacao {
  readonly estado: "pede-confirmacao" | "sucesso" | "falha";
  readonly codigo: number;
  readonly mensagem: string;
}

const nativo = requireOptionalNativeModule<{
  podeInstalar(): boolean;
  abrirAutorizacao(): void;
  // As três de baixo e o evento só existem a partir da ATUALIZAR; sem elas fica o instalador antigo.
  infoDaApp?(): InfoPacote;
  infoDoApk?(caminho: string): Promise<InfoPacote>;
  instalarApk?(caminho: string): Promise<void>;
  addListener?(
    evento: "onEstadoInstalacao",
    ouvir: (estado: EstadoInstalacao) => void,
  ): { remove(): void };
}>("JocaAtualizacoes");

const URL_ATUALIZACOES =
  (Constants.expoConfig?.extra?.jocaAtualizacoesUrl as string | undefined) ?? URL_VERSOES;
// Build de teste (servidor local com uma release falsa): os ficheiros podem vir de outra origem.
const QUALQUER_ORIGEM = URL_ATUALIZACOES !== URL_VERSOES;
const PEDIDO_MS = 20_000;
// Sem bytes novos neste tempo, o download dá-se por parado (lei 1: nenhuma espera sem relógio).
const PARADO_MS = 60_000;
const MIME_APK = "application/vnd.android.package-archive";

const falha = (erro: Erro) => ({ ok: false, erro }) as const;
const mensagemDe = (erro: unknown) => (erro instanceof Error ? erro.message : String(erro));

async function pedir(url: string, aceitar: string): Promise<Resultado<string>> {
  const controlo = new AbortController();
  const limite = setTimeout(() => controlo.abort(), PEDIDO_MS);
  try {
    const resposta = await fetch(url, { headers: { Accept: aceitar }, signal: controlo.signal });
    if (resposta.status === 404) return falha({ tipo: "sem-release" });
    if (!resposta.ok) return falha({ tipo: "http", estado: resposta.status });
    return { ok: true, valor: await resposta.text() };
  } catch (erro) {
    console.warn("[joca-atualizacoes] pedido", url, erro);
    return falha({ tipo: "rede" });
  } finally {
    clearTimeout(limite);
  }
}

export async function procurarRelease(
  instalada: string,
): Promise<Resultado<{ readonly tipo: "atual"; readonly versao: string } | Disponivel>> {
  void registar(`procurar: instalada ${instalada || "desconhecida"}`);
  const resultado = await procurar(instalada);
  void registar(
    !resultado.ok
      ? `procurar: ${descreverNoRegisto(resultado.erro)}`
      : resultado.valor.tipo === "atual"
        ? `procurar: atualizada (última v${resultado.valor.versao})`
        : `procurar: versão ${resultado.valor.versao} disponível`,
  );
  return resultado;
}

async function procurar(
  instalada: string,
): Promise<Resultado<{ readonly tipo: "atual"; readonly versao: string } | Disponivel>> {
  const resposta = await pedir(URL_ATUALIZACOES, "application/vnd.github+json");
  if (!resposta.ok) return resposta;
  let json: unknown;
  try {
    json = JSON.parse(resposta.valor);
  } catch {
    return falha({ tipo: "invalida", falta: "tag" });
  }
  const avaliacao = avaliarRelease(json, instalada, { qualquerOrigem: QUALQUER_ORIGEM });
  return avaliacao.tipo === "invalida"
    ? falha({ tipo: "invalida", falta: avaliacao.falta })
    : { ok: true, valor: avaliacao };
}

/** Descarrega o APK para a cache e só o devolve se o sha256 bater com o publicado. */
export async function descarregarApk(
  release: Disponivel,
  controlo: AbortController,
  progresso: (pct: number | null) => void,
  verificar: () => void,
): Promise<Resultado<File>> {
  void registar(`descarregar: ${release.apkNome}`);
  const resultado = await descarregar(release, controlo, progresso, verificar);
  void registar(
    resultado.ok ? "sha256: confere" : `descarregar: ${descreverNoRegisto(resultado.erro)}`,
  );
  return resultado;
}

async function descarregar(
  release: Disponivel,
  controlo: AbortController,
  progresso: (pct: number | null) => void,
  verificar: () => void,
): Promise<Resultado<File>> {
  const esperado = await pedir(release.sha256Url, "text/plain");
  if (!esperado.ok) return esperado;
  const hash = lerSha256(esperado.valor);
  if (!hash) return falha({ tipo: "sha256-ilegivel" });

  const pasta = new Directory(Paths.cache, "joca-atualizacoes");
  const apk = new File(pasta, release.apkNome);
  let ultimoByte = Date.now();
  let parado = false;
  const vigia = setInterval(() => {
    if (Date.now() - ultimoByte < PARADO_MS) return;
    parado = true;
    controlo.abort();
  }, 5_000);
  let pctAnterior: number | null = null;
  try {
    // Só fica a versão que se está a descarregar (as anteriores já foram instaladas ou recusadas).
    if (pasta.exists) pasta.delete();
    pasta.create({ intermediates: true });
    await File.downloadFileAsync(release.apkUrl, apk, {
      idempotent: true,
      signal: controlo.signal,
      onProgress: ({ bytesWritten, totalBytes }) => {
        ultimoByte = Date.now();
        const pct = totalBytes > 0 ? Math.floor((bytesWritten / totalBytes) * 100) : null;
        if (pct === pctAnterior) return;
        pctAnterior = pct;
        progresso(pct);
      },
    });
  } catch (erro) {
    console.warn("[joca-atualizacoes] download", erro);
    return falha({ tipo: parado ? "parado" : controlo.signal.aborted ? "cancelado" : "download" });
  } finally {
    clearInterval(vigia);
  }

  verificar();
  try {
    if ((await apk.digest("SHA-256")).toLowerCase() === hash) return { ok: true, valor: apk };
    apk.delete();
    return falha({ tipo: "sha256-diferente" });
  } catch (erro) {
    console.warn("[joca-atualizacoes] sha256", erro);
    return falha({ tipo: "download" });
  }
}

let estadoNoRegisto: { remove(): void } | undefined;

/** Ouve o estado da sessão de instalação (só com o módulo novo). Devolve como parar de ouvir. */
export function ouvirEstadoInstalacao(ouvir: (estado: EstadoInstalacao) => void): () => void {
  const subscricao = nativo?.addListener?.("onEstadoInstalacao", ouvir);
  return () => subscricao?.remove();
}

/**
 * Confere o APK (mesmo pacote, versionCode maior, mesma chave) e entrega-o ao Android:
 * - `sessao`: sessão PackageInstaller sem toque; o resultado chega por `ouvirEstadoInstalacao`;
 * - `instalador`: módulo antigo, abre o instalador do sistema;
 * - `autorizacao`: falta «Instalar apps desconhecidas», abriu-se o ecrã das definições.
 */
export async function instalarVerificado(
  release: Disponivel,
  apk: File,
): Promise<Resultado<"sessao" | "instalador" | "autorizacao">> {
  if (nativo && !nativo.podeInstalar()) {
    void registar("instalar: falta a autorização «Instalar apps desconhecidas»");
    nativo.abrirAutorizacao();
    return { ok: true, valor: "autorizacao" };
  }
  const { infoDaApp, infoDoApk, instalarApk } = nativo ?? {};
  if (!infoDaApp || !infoDoApk || !instalarApk) {
    void registar("instalar: módulo antigo, abre o instalador do Android");
    try {
      await apk.preview({ mimeType: MIME_APK });
      return { ok: true, valor: "instalador" };
    } catch (erro) {
      void registar(`instalar: instalador falhou ${mensagemDe(erro)}`);
      return falha({ tipo: "instalador" });
    }
  }
  try {
    const doApk = await infoDoApk(apk.uri);
    const daApp = infoDaApp();
    const verificacao = verificarApk(doApk, daApp);
    void registar(
      `verificarApk: ${doApk.pacote || "?"} ${doApk.versionCode} (instalada ${daApp.versionCode}), ` +
        `certificados ${doApk.certificados.length}/${daApp.certificados.length} → ` +
        (verificacao.ok ? "ok" : verificacao.razao),
    );
    if (!verificacao.ok) {
      try {
        apk.delete();
      } catch (erro) {
        void registar(`verificarApk: não apagou o APK ${mensagemDe(erro)}`);
      }
      return falha({ tipo: "apk-recusado", razao: verificacao.razao });
    }
    estadoNoRegisto ??= nativo?.addListener?.("onEstadoInstalacao", (e) => {
      void registar(`estado: ${e.estado} (${e.codigo}) ${e.mensagem}`.trimEnd());
    });
    void registar(`sessão: a instalar v${release.versao}`);
    await instalarApk(apk.uri);
    return { ok: true, valor: "sessao" };
  } catch (erro) {
    void registar(`sessão: falhou ${mensagemDe(erro)}`);
    return falha({ tipo: "instalador" });
  }
}

export function textoDoErro(erro: Erro): string {
  switch (erro.tipo) {
    case "rede":
      return jocaTexto_t("Couldn't reach the updates server. Check the connection and try again.");
    case "http":
      return jocaTexto_p("The updates server answered with error {0}. Try again later.", [
        erro.estado,
      ]);
    case "sem-release":
      return jocaTexto_t("No version has been published yet.");
    case "invalida":
      return erro.falta === "tag"
        ? jocaTexto_t("The published version has no valid number (tag).")
        : erro.falta === "apk"
          ? jocaTexto_t("The published version has no file for this phone.")
          : jocaTexto_t("The published version has no checksum file (.sha256).");
    case "sha256-ilegivel":
      return jocaTexto_t("The published checksum file is not valid.");
    case "download":
    case "cancelado":
      return jocaTexto_t("The download failed. Try again.");
    case "parado":
      return jocaTexto_t("The download stopped receiving data. Try again.");
    case "sha256-diferente":
      return jocaTexto_t(
        "The downloaded file doesn't match its checksum (sha256). It was deleted and nothing was installed.",
      );
    case "apk-recusado":
      return erro.razao === "pacote"
        ? jocaTexto_t("This file is not Joca Studio. Nothing was installed.")
        : erro.razao === "versao"
          ? jocaTexto_t(
              "This update is not newer than the installed version. Nothing was installed.",
            )
          : jocaTexto_t(
              "This update is not signed with the Joca Studio key. Nothing was installed.",
            );
    case "instalador":
      return jocaTexto_t("Couldn't open the Android installer.");
    case "android-recusou":
      return jocaTexto_p("Android refused the update: {0}", [erro.mensagem]);
  }
}
