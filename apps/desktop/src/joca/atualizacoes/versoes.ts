// Joca Studio — U-ATUAL: lê a última versão publicada no repo público de versões e escolhe o
// ficheiro a descarregar. Lógica pura (sem rede nem disco), partilhada pelo atualizador do Mac.
// Contrato (igual no telemóvel): `GET <URL_VERSOES>` devolve a release do GitHub; `tag_name` é
// `v<versão>`; cada instalável tem ao lado `<nome>.sha256` só com o hash em hexadecimal.
import { REPO_VERSOES, URL_ULTIMA_VERSAO } from "@t3tools/shared/jocaVersoes";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Schema from "effect/Schema";

export const URL_VERSOES = URL_ULTIMA_VERSAO;
/** Só para testes: substitui o URL por inteiro (um JSON com a mesma forma). */
export const ENV_URL_VERSOES = "JOCA_ATUALIZACOES_URL";

const ReleaseGitHub = Schema.Struct({
  tag_name: Schema.String,
  body: Schema.optional(Schema.NullOr(Schema.String)),
  published_at: Schema.optional(Schema.NullOr(Schema.String)),
  assets: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      browser_download_url: Schema.String,
      size: Schema.optional(Schema.Number),
    }),
  ),
});
const decodeReleaseGitHub = Schema.decodeUnknownSync(ReleaseGitHub);

interface Ficheiro {
  readonly nome: string;
  readonly url: string;
  readonly tamanho: number | null;
}

export interface Release {
  readonly versao: string;
  readonly notas: string;
  readonly data: string | null;
  readonly ficheiros: ReadonlyArray<Ficheiro>;
}

/** `v1.0.1` → `1.0.1`; `null` se a tag não for uma versão semver. */
function versaoDaTag(tag: string): string | null {
  const versao = tag.trim().replace(/^v/, "");
  // Só x.y.z: a versão entra em caminhos de pastas; pré-release e build («-a/../..») nunca.
  return /^\d+\.\d+\.\d+$/.test(versao) && parseSemver(versao) !== null ? versao : null;
}

export function lerRelease(json: unknown): Release {
  const release = decodeReleaseGitHub(json);
  const versao = versaoDaTag(release.tag_name);
  if (versao === null) {
    throw new Error(`The latest release tag "${release.tag_name}" is not a version.`);
  }
  return {
    versao,
    notas: release.body ?? "",
    data: release.published_at ?? null,
    ficheiros: release.assets.map((asset) => ({
      nome: asset.name,
      url: asset.browser_download_url,
      tamanho: asset.size ?? null,
    })),
  };
}

export function eMaisNova(candidata: string, instalada: string): boolean {
  // Uma versão instalada fora do semver (build sem JOCA_VERSAO) não se compara: não se oferece nada.
  if (parseSemver(instalada) === null) return false;
  return compareSemverVersions(candidata, instalada) > 0;
}

export function nomeDoZipMac(versao: string, arch: string): string {
  return `Joca-Studio-${versao}-mac-${arch}.zip`;
}

/** `true` só para um ficheiro da release `v<versao>` do repo das versões (depois de normalizar o URL). */
export function urlDoRepo(url: string, versao: string): boolean {
  let alvo: URL;
  try {
    alvo = new URL(url);
  } catch {
    return false;
  }
  return (
    alvo.origin === "https://github.com" &&
    alvo.username === "" &&
    alvo.password === "" &&
    alvo.pathname.startsWith(`/${REPO_VERSOES}/releases/download/v${versao}/`)
  );
}

/** O instalável e o `.sha256` dele; falha a dizer qual falta ou qual vem de fora do repo. */
export function escolherFicheiro(
  release: Release,
  nome: string,
  { qualquerOrigem }: { readonly qualquerOrigem: boolean },
): { readonly instalavel: Ficheiro; readonly sha256: Ficheiro } {
  const instalavel = release.ficheiros.find((ficheiro) => ficheiro.nome === nome);
  const sha256 = release.ficheiros.find((ficheiro) => ficheiro.nome === `${nome}.sha256`);
  if (instalavel === undefined || sha256 === undefined) {
    const falta = instalavel === undefined ? nome : `${nome}.sha256`;
    throw new Error(`Version ${release.versao} has no ${falta} for this computer.`);
  }
  if (!qualquerOrigem) {
    for (const ficheiro of [instalavel, sha256]) {
      if (!urlDoRepo(ficheiro.url, release.versao)) {
        throw new Error(
          `Version ${release.versao} has ${ficheiro.nome} outside the Joca Studio versions repository.`,
        );
      }
    }
  }
  return { instalavel, sha256 };
}

/** O conteúdo de um `.sha256`: o hash, opcionalmente seguido do nome (formato do `shasum`). */
export function lerSha256(texto: string): string {
  const hash = texto.trim().split(/\s+/, 1)[0]?.toLowerCase() ?? "";
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    throw new Error("The published SHA-256 file does not hold a SHA-256 hash.");
  }
  return hash;
}
