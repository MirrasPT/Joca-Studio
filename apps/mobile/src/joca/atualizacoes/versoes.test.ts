import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import {
  avaliarRelease,
  descreverNoRegisto,
  type InfoPacote,
  lerSha256,
  nomeDoApk,
  urlDoRepo,
  verificarApk,
  versionCodeDe,
} from "./versoes";

const HASH = "a".repeat(64);
const BASE = "https://github.com/MirrasPT/Joca-Studio/releases/download";

function release(tag: string, extra: Record<string, unknown> = {}) {
  const versao = tag.replace(/^v/, "");
  return {
    tag_name: tag,
    body: "  Novidades da versão.\n",
    assets: [
      { name: `Joca-Studio-${versao}.dmg`, browser_download_url: `${BASE}/${tag}/x.dmg` },
      { name: nomeDoApk(versao), browser_download_url: `${BASE}/${tag}/${nomeDoApk(versao)}` },
      {
        name: `${nomeDoApk(versao)}.sha256`,
        browser_download_url: `${BASE}/${tag}/${nomeDoApk(versao)}.sha256`,
      },
    ],
    ...extra,
  };
}

describe("versionCodeDe", () => {
  it.each([
    ["1.0.0", 10000],
    ["1.0.1", 10001],
    ["1.2.3", 10203],
    ["2.99.99", 29999],
    ["0.0.1", 1],
  ])("%s → %i", (versao, codigo) => {
    expect(versionCodeDe(versao)).toBe(codigo);
  });

  it("sobe sempre entre versões seguidas", () => {
    const ordem = ["1.0.0", "1.0.1", "1.0.99", "1.1.0", "1.99.99", "2.0.0"].map(versionCodeDe);
    expect(ordem).toEqual([...ordem].toSorted((a, b) => a - b));
    expect(new Set(ordem).size).toBe(ordem.length);
  });

  it.each(["1.0", "v1.0.0", "1.0.0-beta", "01.0.0", "1.100.0", "1.0.100", "0.0.0", ""])(
    "recusa %j",
    (versao) => {
      expect(() => versionCodeDe(versao)).toThrow(/JOCA_VERSAO/);
    },
  );
});

describe("lerSha256", () => {
  it("aceita só o hash, com espaços e quebra de linha nas pontas", () => {
    expect(lerSha256(`${HASH}\n`)).toBe(HASH);
    expect(lerSha256(`  ${"AB".repeat(32)}  `)).toBe("ab".repeat(32));
  });

  it.each([`${HASH}  Joca-Studio-1.0.1-android-arm64.apk`, "a".repeat(63), "g".repeat(64), ""])(
    "recusa %j",
    (texto) => {
      expect(lerSha256(texto)).toBeNull();
    },
  );
});

describe("avaliarRelease", () => {
  it("versão mais nova: escolhe o APK e o .sha256 pelo nome do contrato", () => {
    expect(avaliarRelease(release("v1.0.1"), "1.0.0")).toEqual({
      tipo: "disponivel",
      versao: "1.0.1",
      notas: "Novidades da versão.",
      apkNome: "Joca-Studio-1.0.1-android-arm64.apk",
      apkUrl: `${BASE}/v1.0.1/Joca-Studio-1.0.1-android-arm64.apk`,
      sha256Url: `${BASE}/v1.0.1/Joca-Studio-1.0.1-android-arm64.apk.sha256`,
    });
  });

  it.each([
    ["v1.0.0", "1.0.0", "atual"],
    ["v1.0.0", "1.0.1", "atual"],
    ["v1.9.0", "1.10.0", "atual"],
    ["v1.10.0", "1.9.0", "disponivel"],
    ["v2.0.0", "1.99.99", "disponivel"],
    ["v1.0.0", "0.0.0", "disponivel"],
    ["v1.0.0", "desconhecida", "disponivel"],
  ])("tag %s com %s instalada → %s", (tag, instalada, tipo) => {
    expect(avaliarRelease(release(tag), instalada).tipo).toBe(tipo);
  });

  it.each([
    ["sem tag", { tag_name: undefined }, "tag"],
    ["tag sem v", { tag_name: "1.0.1" }, "tag"],
    ["tag que não é semver", { tag_name: "v1.0.1-rc1" }, "tag"],
    ["sem ficheiros", { assets: [] }, "apk"],
    [
      "APK de outra arquitetura",
      {
        assets: [
          { name: "Joca-Studio-1.0.1-android-x86_64.apk", browser_download_url: `${BASE}/a.apk` },
        ],
      },
      "apk",
    ],
    [
      "APK sem .sha256",
      { assets: [{ name: nomeDoApk("1.0.1"), browser_download_url: `${BASE}/v1.0.1/a.apk` }] },
      "sha256",
    ],
    [
      "APK de outra origem",
      {
        assets: [
          {
            name: nomeDoApk("1.0.1"),
            browser_download_url: `https://example.com/v1.0.1/${nomeDoApk("1.0.1")}`,
          },
        ],
      },
      "apk",
    ],
    [
      ".sha256 de outra origem",
      {
        assets: [
          {
            name: nomeDoApk("1.0.1"),
            browser_download_url: `${BASE}/v1.0.1/${nomeDoApk("1.0.1")}`,
          },
          {
            name: `${nomeDoApk("1.0.1")}.sha256`,
            browser_download_url: `${BASE.replace("MirrasPT", "Outro")}/v1.0.1/x.sha256`,
          },
        ],
      },
      "sha256",
    ],
    [
      "URL que não é http",
      { assets: [{ name: nomeDoApk("1.0.1"), browser_download_url: "file:///sdcard/a.apk" }] },
      "apk",
    ],
  ])("%s → falta %s", (_caso, extra, falta) => {
    expect(avaliarRelease(release("v1.0.1", extra), "1.0.0")).toEqual({ tipo: "invalida", falta });
  });

  it.each([null, "texto", [], { message: "Not Found" }])(
    "JSON sem release (%j) → falta a tag",
    (json) => {
      expect(avaliarRelease(json, "1.0.0")).toEqual({ tipo: "invalida", falta: "tag" });
    },
  );

  it("sem notas: texto vazio", () => {
    const r = avaliarRelease(release("v1.0.1", { body: null }), "1.0.0");
    expect(r.tipo === "disponivel" && r.notas).toBe("");
  });

  it("build de teste aceita outra origem", () => {
    const local = "http://192.168.1.2:8080/x";
    const json = release("v1.0.1", {
      assets: [
        { name: nomeDoApk("1.0.1"), browser_download_url: `${local}.apk` },
        { name: `${nomeDoApk("1.0.1")}.sha256`, browser_download_url: `${local}.sha256` },
      ],
    });
    expect(avaliarRelease(json, "1.0.0").tipo).toBe("invalida");
    expect(avaliarRelease(json, "1.0.0", { qualquerOrigem: true }).tipo).toBe("disponivel");
  });
});

describe("urlDoRepo", () => {
  const apk = nomeDoApk("1.0.1");

  it("aceita um ficheiro da release v<versão> do nosso repo", () => {
    expect(urlDoRepo(`${BASE}/v1.0.1/${apk}`, "1.0.1")).toBe(true);
  });

  it.each([
    ["outro dono", `https://github.com/Outro/Joca-Studio/releases/download/v1.0.1/${apk}`],
    ["outro repo", `https://github.com/MirrasPT/outro/releases/download/v1.0.1/${apk}`],
    ["outra tag", `${BASE}/v1.0.2/${apk}`],
    ["tag sem v", `${BASE}/1.0.1/${apk}`],
    ["http", `${BASE.replace("https:", "http:")}/v1.0.1/${apk}`],
    [
      "domínio parecido",
      `https://github.com.evil.io/MirrasPT/Joca-Studio/releases/download/v1.0.1/${apk}`,
    ],
    ["subdomínio", `https://evil.github.com/MirrasPT/Joca-Studio/releases/download/v1.0.1/${apk}`],
    ["caminho a subir", `${BASE}/v1.0.1/../v0.0.1/${apk}`],
    ["subpasta", `${BASE}/v1.0.1/a/${apk}`],
    ["consulta", `${BASE}/v1.0.1/${apk}?x=1`],
    ["sem ficheiro", `${BASE}/v1.0.1/`],
  ])("recusa %s", (_caso, url) => {
    expect(urlDoRepo(url, "1.0.1")).toBe(false);
  });
});

describe("verificarApk", () => {
  const CERT = "ab".repeat(32);
  const app: InfoPacote = { pacote: "app.jocaos.studio", versionCode: 10008, certificados: [CERT] };
  const apk = (extra: Partial<InfoPacote> = {}): InfoPacote => ({
    ...app,
    versionCode: 10009,
    ...extra,
  });

  it("mesmo pacote, versionCode maior e mesma chave → ok", () => {
    expect(verificarApk(apk({ certificados: [CERT.toUpperCase()] }), app)).toEqual({ ok: true });
  });

  it.each([
    ["pacote diferente", apk({ pacote: "com.outro" }), "pacote"],
    ["pacote ilegível", apk({ pacote: "" }), "pacote"],
    ["versionCode igual", apk({ versionCode: 10008 }), "versao"],
    ["versionCode menor", apk({ versionCode: 10007 }), "versao"],
    ["versionCode ilegível", apk({ versionCode: Number.NaN }), "versao"],
    ["outra chave", apk({ certificados: ["cd".repeat(32)] }), "assinatura"],
    ["uma chave a mais", apk({ certificados: [CERT, "cd".repeat(32)] }), "assinatura"],
  ])("%s → %s", (_caso, doApk, razao) => {
    expect(verificarApk(doApk, app)).toEqual({ ok: false, razao });
  });

  it("lista vazia num dos lados é «desconhecido»: segue e o Android decide", () => {
    expect(verificarApk(apk({ certificados: [] }), app)).toEqual({ ok: true });
    expect(verificarApk(apk(), { ...app, certificados: [] })).toEqual({ ok: true });
  });
});

describe("permissões do módulo nativo", () => {
  it("só pede instalar pacotes e atualizar-se sem toque", () => {
    const manifesto = NodeFS.readFileSync(
      new URL(
        "../../../modules/joca-atualizacoes/android/src/main/AndroidManifest.xml",
        import.meta.url,
      ),
      "utf8",
    );
    const permissoes = [...manifesto.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g)].map(
      (m) => m[1],
    );
    expect(permissoes.toSorted()).toEqual([
      "android.permission.REQUEST_INSTALL_PACKAGES",
      "android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION",
    ]);
    expect(manifesto).not.toMatch(/<uses-permission-sdk|<permission\b/);
  });
});

describe("descreverNoRegisto", () => {
  it("writes a sentence, never the error as JSON", () => {
    expect(descreverNoRegisto({ tipo: "sem-release" })).toBe(
      "ainda não há nenhuma versão publicada",
    );
    expect(descreverNoRegisto({ tipo: "http", estado: 500 })).toBe("o servidor respondeu 500");
  });
});
