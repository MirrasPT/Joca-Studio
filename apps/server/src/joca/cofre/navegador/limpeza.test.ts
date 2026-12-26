// JOCA: COFRE-SRV
// oxlint-disable effecttsgo/node-builtin-import -- reads the source tree and an installed package.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import type { BrowserContext, CDPSession, Page } from "playwright-core";
import { describe, expect, it, vi } from "vite-plus/test";

import { limparEReabrir, trabalhadorNovo } from "./limpeza.ts";

const LOJA = "https://exemplo.test";
type Alvo = readonly [id: string, type: string, url: string, perfil?: string];

/** A browser with these workers: each goes when it is told to, unless it is in `teimosos`. */
const navegador = (alvos: ReadonlyArray<Alvo>, teimosos: ReadonlyArray<string> = []) => {
  let vivos: ReadonlyArray<Alvo> = [["esta", "page", `${LOJA}/`], ...alvos];
  const limpas: Array<string> = [];
  const comCache = new Set<string>();
  const contexto = {} as BrowserContext;
  let url = `${LOJA}/entrar`;
  const page = {
    context: () => contexto,
    url: () => url,
    goto: async (para: string) => {
      url = para;
      return null;
    },
    waitForLoadState: async () => {},
  } as unknown as Page;
  const send = async (metodo: string, dados: Record<string, string> = {}) => {
    switch (metodo) {
      case "Target.getTargetInfo":
        return { targetInfo: { targetId: "esta", browserContextId: "p1" } };
      case "Target.getTargets":
        return {
          targetInfos: vivos.map(([targetId, type, dele, browserContextId = "p1"]) => ({
            targetId,
            type,
            url: dele,
            browserContextId,
          })),
        };
      case "Target.closeTarget":
        vivos = vivos.filter(([id]) => id !== dados["targetId"] || teimosos.includes(id));
        return {};
      case "Storage.clearDataForOrigin":
        limpas.push(dados["origin"]!);
        return {};
      default:
        return {
          usageBreakdown: comCache.has(dados["origin"]!)
            ? [{ storageType: "cache_storage", usage: 1 }]
            : [],
        };
    }
  };
  return {
    aba: { page, cdp: { send } as unknown as CDPSession },
    limpas,
    comCache,
    nasce: (alvo: Alvo) => (vivos = [...vivos, alvo]),
    vivos: () => vivos.map(([id]) => id),
    url: () => url,
  };
};

describe("limparEReabrir", () => {
  it("termina os trabalhadores do domínio neste perfil, e limpa também de onde eram", async () => {
    const { aba, limpas, vivos, url } = navegador([
      ["partilhado", "shared_worker", `blob:${LOJA}/1`],
      ["sem-dono", "shared_worker", "data:text/javascript,1"],
      ["subdominio", "worker", "https://www.exemplo.test/w.js"],
      ["servico", "service_worker", `${LOJA}/sw.js`],
      ["outro-site", "shared_worker", "https://outro.test/w.js"],
      ["outro-perfil", "shared_worker", `${LOJA}/w.js`, "p2"],
    ]);
    await limparEReabrir(aba, [LOJA]);
    expect(vivos()).toEqual(["esta", "outro-site", "outro-perfil"]);
    expect(limpas).toEqual([LOJA, "https://www.exemplo.test"]);
    expect(url()).toBe(`${LOJA}/entrar`);
  });

  it("recusa, e abre a página na mesma, se um trabalhador ficar", async () => {
    const { aba, limpas, url } = navegador([["fica", "shared_worker", `${LOJA}/w.js`]], ["fica"]);
    vi.useFakeTimers();
    try {
      const recusa = expect(limparEReabrir(aba, [LOJA])).rejects.toThrow("still running");
      await vi.advanceTimersByTimeAsync(10_000);
      await recusa;
    } finally {
      vi.useRealTimers();
    }
    expect([limpas, url()]).toEqual([[], `${LOJA}/entrar`]);
  });

  it("um trabalhador partilhado que nasce depois não é da página limpa", async () => {
    const { aba, nasce } = navegador([]);
    nasce(["antes", "shared_worker", `${LOJA}/w.js`]);
    expect(await trabalhadorNovo(aba, [LOJA])).toBe(false);
    await limparEReabrir(aba, [LOJA]);
    nasce(["servico", "service_worker", `${LOJA}/sw.js`]);
    expect(await trabalhadorNovo(aba, [LOJA])).toBe(false);
    nasce(["depois", "shared_worker", `blob:https://www.exemplo.test/1`]);
    expect(await trabalhadorNovo(aba, [LOJA])).toBe(true);
    expect(await trabalhadorNovo(aba, ["https://outro.test"])).toBe(false);
  });

  it.each([
    [`${LOJA}/w.js`, false],
    ["https://www.exemplo.test/w.js", false],
    [`blob:${LOJA}/1`, true],
    ["data:text/javascript,1", true],
    ["http://exemplo.test/w.js", true],
  ])("o que o próprio site cria depois (%s) só é estranho: %s", async (url, estranho) => {
    const { aba, nasce, comCache } = navegador([]);
    await limparEReabrir(aba, [LOJA]);
    nasce(["dele", "shared_worker", url]);
    expect(await trabalhadorNovo(aba, [LOJA])).toBe(estranho);
    // Its file could have come from there, and a script could have written it.
    comCache.add(new URL(url).origin === "null" ? LOJA : new URL(url).origin);
    expect(await trabalhadorNovo(aba, [LOJA])).toBe(true);
  });
});

/**
 * With the browser's back-forward cache on, a page left behind comes back with an agent's script still in
 * it, after the site was cleaned. Turning it on, or a new Electron, needs that measured again: go to a page,
 * leave it, go back, and `pageshow` must say `persisted === false`.
 */
it("a cache do «voltar atrás» continua desligada no browser do servidor e no Electron", () => {
  const raiz = NodePath.join(import.meta.dirname, "../../../../../..");
  const ler = (caminho: string) => NodeFS.readFileSync(NodePath.join(raiz, caminho), "utf8");
  const playwright = NodeModule.createRequire(import.meta.url).resolve("playwright-core");
  // Playwright turns it off, unless this server tells it not to.
  expect(
    NodeFS.readFileSync(NodePath.join(NodePath.dirname(playwright), "lib/coreBundle.js"), "utf8"),
  ).toContain('"--disable-back-forward-cache"');
  expect(ler("apps/server/src/preview/ServerBrowserContexts.ts")).toContain(
    'ignoreDefaultArgs: ["--enable-automation"],',
  );
  for (const app of ["server", "desktop"]) {
    const pasta = NodePath.join(raiz, `apps/${app}/src`);
    const comEla = NodeFS.readdirSync(pasta, { recursive: true, encoding: "utf8" })
      .filter((nome) => /\.ts$/.test(nome) && !/\.test\.ts$/.test(nome))
      .filter((nome) =>
        /back-?forward-?cache/i.test(NodeFS.readFileSync(NodePath.join(pasta, nome), "utf8")),
      );
    expect(comEla).toEqual([]);
  }
  // Electron has it off by itself, measured in this version.
  expect(JSON.parse(ler("apps/desktop/package.json")).dependencies.electron).toMatch(/^44\./);
});
