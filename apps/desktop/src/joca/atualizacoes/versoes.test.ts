import { describe, expect, it } from "vite-plus/test";

import {
  eMaisNova,
  escolherFicheiro,
  lerRelease,
  lerSha256,
  nomeDoZipMac,
  urlDoRepo,
} from "./versoes.ts";

const HASH = "a".repeat(64);
const TESTE = { qualquerOrigem: true };

const releaseGitHub = (tag: string, nomes: ReadonlyArray<string>) => ({
  tag_name: tag,
  body: "- Novidade",
  published_at: "2026-11-20T10:00:00Z",
  assets: nomes.map((name) => ({
    name,
    browser_download_url: `https://example.test/${name}`,
    size: 10,
  })),
});

describe("versões", () => {
  it.each([
    ["1.0.1", "1.0.0", true],
    ["1.10.0", "1.9.9", true],
    ["2.0.0", "1.99.99", true],
    ["1.0.0", "1.0.0", false],
    ["1.0.0", "1.0.1", false],
    // Uma app compilada sem JOCA_VERSAO não se compara: nunca se lhe oferece nada.
    ["1.0.1", "desconhecida", false],
  ])("%s é mais nova do que %s: %s", (candidata, instalada, esperado) => {
    expect(eMaisNova(candidata, instalada)).toBe(esperado);
  });

  it("lê a versão da tag e recusa uma tag que não é versão", () => {
    expect(lerRelease(releaseGitHub("v1.2.3", [])).versao).toBe("1.2.3");
    expect(() => lerRelease(releaseGitHub("ultima", []))).toThrow(/not a version/);
    for (const tag of ["v99.0.0-a/../../../Users/x", "v99.0.0+../../y", 'v9.9.9-"$(id)"']) {
      expect(() => lerRelease(releaseGitHub(tag, []))).toThrow(/not a version/);
    }
  });

  it("escolhe o zip do Mac desta arquitetura e o .sha256 dele", () => {
    const nome = nomeDoZipMac("1.0.1", "arm64");
    const release = lerRelease(
      releaseGitHub("v1.0.1", [
        "Joca-Studio-1.0.1-mac-arm64.dmg",
        "Joca-Studio-1.0.1-mac-arm64.dmg.sha256",
        nome,
        `${nome}.sha256`,
        "Joca-Studio-1.0.1-android-arm64.apk",
      ]),
    );
    const escolha = escolherFicheiro(release, nome, TESTE);
    expect(nome).toBe("Joca-Studio-1.0.1-mac-arm64.zip");
    expect(escolha.instalavel.url).toBe(`https://example.test/${nome}`);
    expect(escolha.sha256.nome).toBe(`${nome}.sha256`);
  });

  it("diz qual ficheiro falta", () => {
    const nome = nomeDoZipMac("1.0.1", "x64");
    const semZip = lerRelease(releaseGitHub("v1.0.1", ["Joca-Studio-1.0.1-mac-arm64.zip"]));
    const semHash = lerRelease(releaseGitHub("v1.0.1", [nome]));
    expect(() => escolherFicheiro(semZip, nome, TESTE)).toThrow(`has no ${nome} for`);
    expect(() => escolherFicheiro(semHash, nome, TESTE)).toThrow(`has no ${nome}.sha256 for`);
  });

  it("lê o hash só ou no formato do shasum, e recusa o resto", () => {
    expect(lerSha256(`${HASH}\n`)).toBe(HASH);
    expect(lerSha256(`${HASH.toUpperCase()}  Joca-Studio-1.0.1-mac-arm64.zip\n`)).toBe(HASH);
    expect(() => lerSha256("")).toThrow(/SHA-256/);
    expect(() => lerSha256("a".repeat(63))).toThrow(/SHA-256/);
    expect(() => lerSha256("<html>Not Found</html>")).toThrow(/SHA-256/);
  });

  it("só aceita ficheiros da release desta versão no repo das versões", () => {
    const prefixo = "https://github.com/MirrasPT/Joca-Studio/releases/download/v1.0.1/";
    expect(urlDoRepo(`${prefixo}Joca-Studio-1.0.1-mac-arm64.zip`, "1.0.1")).toBe(true);
    for (const url of [
      "https://github.com/outro/Joca-Studio/releases/download/v1.0.1/a.zip",
      "https://github.com/MirrasPT/joca-studio-versoes/releases/download/v1.0.1/a.zip",
      "https://github.com/MirrasPT/Joca-Studio/releases/download/v1.0.0/a.zip",
      "http://github.com/MirrasPT/Joca-Studio/releases/download/v1.0.1/a.zip",
      "https://github.com/MirrasPT/Joca-Studio.evil/releases/download/v1.0.1/a.zip",
      "https://github.com.evil.test/MirrasPT/Joca-Studio/releases/download/v1.0.1/a.zip",
      `${prefixo}../../../../../outro/repo/releases/download/v1.0.1/a.zip`,
      "https://x@github.com/MirrasPT/Joca-Studio/releases/download/v1.0.1/a.zip",
      "não é um URL",
    ]) {
      expect(urlDoRepo(url, "1.0.1")).toBe(false);
    }
  });

  it("recusa ficheiros de fora do repo, exceto num feed de teste", () => {
    const nome = nomeDoZipMac("1.0.1", "arm64");
    const release = lerRelease(releaseGitHub("v1.0.1", [nome, `${nome}.sha256`]));
    expect(() => escolherFicheiro(release, nome, { qualquerOrigem: false })).toThrow(
      /outside the Joca Studio versions repository/,
    );
    expect(escolherFicheiro(release, nome, TESTE).instalavel.nome).toBe(nome);

    const doRepo = lerRelease({
      ...releaseGitHub("v1.0.1", []),
      assets: [nome, `${nome}.sha256`].map((name) => ({
        name,
        browser_download_url: `https://github.com/MirrasPT/Joca-Studio/releases/download/v1.0.1/${name}`,
      })),
    });
    expect(escolherFicheiro(doRepo, nome, { qualquerOrigem: false }).sha256.nome).toBe(
      `${nome}.sha256`,
    );
  });
});
