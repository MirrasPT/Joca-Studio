// oxlint-disable effecttsgo/global-timers -- Playwright corre fora do runtime do Effect.
// Joca Studio — COFRE-SRV: tira de um site o que um script do agente pode lá ter deixado a correr na próxima
// página: os trabalhadores, que podem viver sem página nenhuma, a cache de ficheiros da app e os service
// workers. Não toca em cookies nem em localStorage.
import type { BrowserContext, CDPSession, Page } from "playwright-core";

import { desteComputador } from "./banais.ts";
import { mesmoSite, siteDe } from "./sitio.ts";

const PRAZO_MS = 5_000;
const PASSO_MS = 50;
const TIPOS = ["cache_storage", "service_workers"];

interface Trabalhador {
  readonly id: string;
  readonly tipo: string;
  readonly url: string;
  readonly origem: string | undefined;
}

/** Every worker of these sites in this tab's profile. Rejects when the browser does not say. */
const trabalhadoresDe = async (
  cdp: Pick<CDPSession, "send">,
  origens: ReadonlyArray<string>,
): Promise<ReadonlyArray<Trabalhador>> => {
  const { targetInfo: esta } = await cdp.send("Target.getTargetInfo");
  const { targetInfos } = await cdp.send("Target.getTargets", { filter: [{}] });
  if (
    esta.browserContextId === undefined ||
    !targetInfos.some(({ targetId }) => targetId === esta.targetId)
  )
    throw new Error("The browser did not list its workers.");
  return targetInfos.flatMap(({ targetId, type, url, browserContextId }) => {
    if (!type.includes("worker") || browserContextId !== esta.browserContextId) return [];
    const lida = URL.parse(url)?.origin;
    const origem = lida === "null" ? undefined : lida;
    // A shared one that does not say whose it is counts as theirs.
    const deles =
      origem === undefined
        ? type === "shared_worker"
        : origens.some((outra) => mesmoSite(outra, origem));
    return deles ? [{ id: targetId, tipo: type, url, origem }] : [];
  });
};

/** Returns where they were from. Rejects if one is still there at the end. */
const terminarTrabalhadores = async (
  cdp: Pick<CDPSession, "send">,
  origens: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> => {
  const donos = new Set<string>();
  for (let espera = 0; espera <= PRAZO_MS; espera += PASSO_MS) {
    const vivos = await trabalhadoresDe(cdp, origens);
    if (vivos.length === 0) return [...donos];
    for (const { id, origem } of vivos) {
      if (origem !== undefined) donos.add(origem);
      await cdp.send("Target.closeTarget", { targetId: id }).catch(() => {});
    }
    await new Promise((resolve) => setTimeout(resolve, PASSO_MS));
  }
  throw new Error("A worker of the site is still running.");
};

/** Per profile and site, the shared workers of the page that opened clean: any other came from elsewhere. */
const daPaginaLimpa = new WeakMap<BrowserContext, Map<string, ReadonlySet<string>>>();

const partilhados = async (cdp: Pick<CDPSession, "send">, origens: ReadonlyArray<string>) =>
  (await trabalhadoresDe(cdp, origens)).filter(({ tipo }) => tipo === "shared_worker");

/** Its file came from the site itself. A `blob:` or `data:` one can hold anything a script wrote. */
const doProprioSite = ({ url }: Trabalhador) =>
  url.startsWith("https:") || (url.startsWith("http:") && desteComputador(url));

const guarda = async (
  cdp: Pick<CDPSession, "send">,
  origin: string,
  tipos: ReadonlyArray<string>,
): Promise<boolean> => {
  const { usageBreakdown } = await cdp.send("Storage.getUsageAndQuota", { origin });
  return usageBreakdown.some(({ storageType, usage }) => tipos.includes(storageType) && usage > 0);
};

/**
 * Leaves the page first: one still open can write the cache again. Rejects unless the browser says nothing
 * is left; the page opens again either way.
 */
export const limparEReabrir = async (
  aba: {
    readonly page: Pick<Page, "context" | "goto" | "url" | "waitForLoadState">;
    readonly cdp: Pick<CDPSession, "send">;
  },
  origens: ReadonlyArray<string>,
): Promise<void> => {
  const { page, cdp } = aba;
  const url = page.url();
  await page.goto("about:blank", { timeout: PRAZO_MS });
  try {
    const donos = await terminarTrabalhadores(cdp, origens);
    for (const origin of new Set([...origens, ...donos])) {
      await cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: TIPOS.join(",") });
      if (await guarda(cdp, origin, TIPOS))
        throw new Error("The site still keeps files in the browser.");
    }
    if ((await trabalhadoresDe(cdp, origens)).length > 0)
      throw new Error("A worker started while the site was cleaned.");
  } finally {
    await page.goto(url, { timeout: PRAZO_MS, waitUntil: "commit" });
  }
  await page.waitForLoadState("load", { timeout: PRAZO_MS }).catch(() => {});
  const doPerfil = daPaginaLimpa.get(page.context()) ?? new Map<string, ReadonlySet<string>>();
  daPaginaLimpa.set(page.context(), doPerfil);
  const vivos = new Set((await partilhados(cdp, origens)).map(({ id }) => id));
  for (const origem of origens) doPerfil.set(siteDe(origem), vivos);
};

/**
 * Whether a cleaned site has a shared worker its clean page did not start by the time it opened. A service
 * worker is not one: once unregistered, its next file comes from the site. So does the file of the site's
 * own shared worker, as long as nothing is in the cache it could have come from instead.
 */
export const trabalhadorNovo = async (
  aba: { readonly page: Pick<Page, "context">; readonly cdp: Pick<CDPSession, "send"> },
  origens: ReadonlyArray<string>,
): Promise<boolean> => {
  const doPerfil = daPaginaLimpa.get(aba.page.context());
  const conhecidos = origens.flatMap((origem) => doPerfil?.get(siteDe(origem)) ?? []);
  if (conhecidos.length === 0) return false;
  const novos = (await partilhados(aba.cdp, origens)).filter(
    ({ id }) => !conhecidos.some((vistos) => vistos.has(id)),
  );
  if (novos.length === 0) return false;
  if (!novos.every(doProprioSite)) return true;
  const donos = new Set([...origens, ...novos.flatMap(({ origem }) => origem ?? [])]);
  const comCache = await Promise.all(
    [...donos].map((origem) => guarda(aba.cdp, origem, ["cache_storage"])),
  );
  return comCache.includes(true);
};
