// Joca Studio — COFRE-SRV: a regra que diz o que o agente lê de um browser onde o cofre escreveu. Vive só
// aqui, e cada operação do browser está em `OPERACOES`: sem linha lá, é recusada.
// 1. O estado é do perfil do browser, não do chat: quem partilha o perfil partilha o que lá ficou.
// 2. Uma janela sem endereço próprio conta como sendo de todos os sites: herda o de quem a abriu.
// 3. Pergunta-se antes, durante e depois: o que já corria quando o site fecha pára e deita-se fora.
// Um site com PIN, códigos, cartão ou dados pessoais fecha até ao prazo. Com uma palavra-passe, o texto, as
// imagens e a gravação voltam quando já não houver aberta uma página onde foi escrita; os scripts só no prazo,
// porque há sempre mais um sítio onde uma página a pode ter deixado. O documento onde o cofre escreveu fica
// fechado enquanto estiver aberto, mesmo depois do prazo.
// 4. Um site onde correu um script do agente fica marcado, também no disco, até ser limpo (`limpeza.ts`).
// 5. O site é o domínio com os seus subdomínios (`sitio.ts`) para os scripts, a marca e a limpeza, e para tudo
// quando é um PIN, um código ou um cartão. As imagens de uma palavra-passe ou de dados pessoais fecham só no
// endereço onde se escreveu, e em qualquer página, de qualquer site, que mostre nesse momento o que se escreveu.
// Só limita as ferramentas do agente, nunca uma pessoa.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- written in the same step that closes a site.
import * as NodeFS from "node:fs";

import type { PreviewAutomationOperation } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { Page } from "playwright-core";

import { ServerBrowserOperationError } from "../../../preview/ServerBrowserPage.ts";
import { JOCA_SEGREDOS_TTL_MS } from "../tipos.ts";
import { haSegredos, type NoSite, temSegredo, type TextoDaPagina } from "./redigir.ts";
import { mesmoSite, siteDe } from "./sitio.ts";

const ABA_SELADA = "Joca Studio is entering saved data in this tab; browser reads are paused.";
const FECHADO = "scripts, images, recordings, copy and drag stay off on this site";
const COM_REFS = "Use preview_snapshot and its element refs, or ask the user.";
const ateA = (ate: number) =>
  `${DateTime.formatIso(DateTime.makeUnsafe(ate)).slice(0, 16).replace("T", " ")} UTC`;
const SITE_FECHADO = (ate: number) =>
  `Saved data was entered on this site, so ${FECHADO} in every tab until ${ateA(ate)}. Opening another page does not change that. ${COM_REFS}`;
const LISTA_ESTRAGADA = (ate: number) =>
  `Joca Studio could not read its list of sites where saved data was entered, so every site counts as one: ${FECHADO} until ${ateA(ate)}. Opening another page does not change that. ${COM_REFS}`;
const PAGINA_FECHADA = `Saved data was entered on this page, so ${FECHADO}. Open another page with preview_navigate.`;
const PASSWORD_ABERTA = (onde: string, ate: number) =>
  `The page open in ${onde} holds a password that was entered, so ${FECHADO} for now. Open another page there with preview_navigate, or close that tab. Images, recordings and waiting for text then come back; scripts stay off until ${ateA(ate)}.`;
const PASSWORD_A_ENTRAR = `A password is being entered on this site, so ${FECHADO} for now. Try again in a few seconds.`;
const AVISO_ABERTO = (onde: string) =>
  `A dialog is open in ${onde}, on this same site, so Joca Studio can't tell whether a password is still showing there: ${FECHADO} for now. Answer it with preview_dialog, or ask the user to, then try again.`;
const SEM_RESPOSTA = (onde: string) =>
  `The page in ${onde}, on this same site, did not say whether a password is still showing there: ${FECHADO} for now. Reload it with preview_navigate or close that tab, then try again.`;
const SCRIPTS_FECHADOS = (ate: number) =>
  `Saved data was entered on this site, so scripts stay off on this site, on every page, tab and subdomain, until ${ateA(ate)}. Opening another page does not change that. Images, recordings and waiting for text work here. ${COM_REFS}`;
const PAGINA_TAPADA = `This page shows saved data that was entered earlier, so scripts, images, recordings, copy and drag stay off while it does. They come back on a page that does not show it. ${COM_REFS}`;
const AVISO_AQUI = `A dialog is open in this tab, so Joca Studio can't tell whether the page shows saved data that was entered. Answer it with preview_dialog, or ask the user to, then try again.`;
const PAGINA_CALADA = `The page did not say whether it shows saved data that was entered earlier, so scripts, images, recordings, copy and drag are off for now. Try again, or reload it with preview_navigate.`;
const SELADA_AO_LADO = (onde: string) =>
  `The page open in ${onde}, on this same site, still holds saved data that was entered, so scripts stay off here. Open another page there with preview_navigate, or close that tab, then try again.`;
const PAGINA_ILEGIVEL = `This page is or holds a PDF, a picture or another document whose text Joca Studio can't read, on a site where saved data was entered, so it gives no image and no recording: the data could be showing there. Ask the user to open it themselves, or to say what they need from it.`;
const SEM_SITE = (ate: number) =>
  `This page has no address of its own, so Joca Studio can't tell which site it belongs to. Saved data was entered on another page of this browser, so scripts, images, recordings, copy and drag stay off here until ${ateA(ate)}. Open the page you need with preview_navigate.`;
const OPERACAO_DESCONHECIDA = `This operation has no rule for sites with saved data, so it is refused.`;
const SO_REFS =
  "Pass only element refs from preview_snapshot here, not other selectors, text or addresses.";
const FECHOU_A_MEIO =
  "Saved data was entered on this site while this ran, or this ended on such a site, so its result was dropped. Take a fresh preview_snapshot.";
const SEM_COLAR = (ate: number) =>
  `Paste is off in every tab until ${ateA(ate)}, because the clipboard can hold saved data that was entered. Use preview_act type instead.`;
export const GRAVACAO_DEITADA_FORA =
  "The recording was dropped because the tab showed a site where saved data was entered.";
const NADA_ENTROU = "Scripts ran on this site, so nothing was entered.";
const TRABALHADOR_NOVO =
  "Nothing was entered: Joca Studio could not confirm where the code of a background worker on this site comes from. Take a fresh snapshot and retry.";
const PREENCHE_A_PESSOA = "Don't keep trying: ask the user to fill this in on the page.";
const SITE_TEIMOSO = `Nothing was entered, for the second time in a row: this site starts background workers, and Joca Studio could not confirm where their code comes from. ${PREENCHE_A_PESSOA}`;
const NAO_SE_LIMPA = `Nothing was entered, for the second time in a row: Joca Studio could not clear what this site keeps in the browser. ${PREENCHE_A_PESSOA}`;
const SCRIPTS_ANTES = `${NADA_ENTROU} Take a fresh snapshot and retry.`;
const SITE_LIMPO = `${NADA_ENTROU} Joca Studio cleared the files this site kept in the browser and opened the page again, so what was typed there is gone. Fill in again what you had already filled in, then take a fresh snapshot and retry.`;
const OUTRAS_ABAS = (ondes: ReadonlyArray<string>) =>
  `${NADA_ENTROU} The page can only be cleaned when no other tab or window shows this site. Close ${ondes.join(", ")}, then retry.`;
const LIMPEZA_FALHOU = `${NADA_ENTROU} Joca Studio could not clear what they may have left in the browser. If a dialog is open, answer it with preview_dialog. Open the page again with preview_navigate and retry, or ask the user to enter it.`;

const SO_REF = /^\s*aria-ref\s*=\s*\S+\s*$/;
/** The origin of a window with no address of its own. */
const TODOS = "*";
const SEM_ENDERECO = /^(?:about|blob|data|javascript):|^$/i;

const origemDaJanela = (url: string): string => {
  if (SEM_ENDERECO.test(url)) return TODOS;
  const lida = URL.parse(url);
  if (lida === null) return TODOS;
  return lida.origin === "null" ? lida.protocol : lida.origin;
};

/** Where a password was found after its page closed: in a field, or kept by the browser. */
export type OndeFicou = "campo" | "guardada" | null;

interface Login {
  readonly perfil: string;
  readonly chave: string;
  readonly origem: string;
  readonly ate: number;
  readonly password: string;
  /** Each document it was in, and its tab. */
  readonly documentos: Map<string, string>;
  aEscrever: boolean;
  /** Seen gone from every page and from what the site keeps: after a restart only scripts stay off. */
  limpo: boolean;
}

/** Why a page is closed. `deAntes`: from before a restart, so what was entered is unknown. */
interface Fecho {
  readonly deAntes: boolean;
  readonly porque: string;
  /** Said in the snapshot too, when the page itself has no text that explains it. */
  readonly aviso?: string;
}

interface Aba {
  /** Whose cookies and storage it uses. */
  readonly perfil: string;
  /** Shared by a tab and the windows opened from it: only those can hold on to one another. */
  readonly grupo: string;
  /** Every origin the group showed: a window with no address keeps the one of who opened it. */
  readonly sitesDoGrupo: Set<string>;
  documento: string;
  /** The documents agent scripts reached, and from which origins. */
  readonly comScripts: Map<string, Set<string>>;
  /** What its frames showed: one that went blank keeps the site it came from. */
  readonly molduras: Set<string>;
  readonly pagina: Pick<Page, "frames" | "mainFrame">;
  readonly duraMais: boolean;
  readonly temAviso: () => boolean;
  /** Looks for a password in what this tab shows and keeps. Rejects without an answer. */
  readonly procurar: ((password: string) => Promise<OndeFicou>) | undefined;
  /** Called when what the tab shows is closed, for work that goes on by itself. */
  readonly aoFechar: (() => void) | undefined;
  /** The text of the page as it is now, every frame included. Rejects without an answer. */
  readonly textos: (() => Promise<ReadonlyArray<TextoDaPagina>>) | undefined;
  /** Whether it holds a document `textos` cannot read, such as a PDF. Rejects without an answer. */
  readonly ilegivel: (() => Promise<boolean>) | undefined;
  /** Differs when the page, or what is laid out in it, changed since it was last asked. */
  readonly mudancas: (() => Promise<string>) | undefined;
  /** `mudancas` when `verQuadro` last asked. */
  ultimaMudanca: string | undefined;
  /** What each reading going on has seen the tab show. */
  readonly leituras: Set<Set<string>>;
}

const abas = new Map<string, Aba>();
const abasSeladas = new Set<string>();
/** Where the vault wrote. Past `ate` what it wrote is forgotten, so the text of the page is not shown either. */
const documentosSelados = new Map<
  string,
  Map<string, { readonly deAntes: boolean; readonly ate: number }>
>();
/** Per profile: the origin, or the whole site as `siteDe` names it, and until when. */
const sites = new Map<string, Map<string, { readonly ate: number; readonly deAntes: boolean }>>();
/** Per profile, the sites where only scripts stay off. */
const semScripts = new Map<string, Map<string, number>>();
/**
 * Per profile, where an agent's script ran since the site was last cleaned: it can have changed the files
 * the site opens next. The number tells a new mark from the one being cleaned.
 */
const sujos = new Map<string, Map<string, { readonly marca: number; readonly em: number }>>();
/**
 * Per profile and address, the refusals to write in a row since an agent's script last ran there. The
 * first one for a worker of the site starts them again: before it, the script was the reason.
 */
const recusas = new Map<string, { readonly vezes: number; readonly trabalhador: boolean }>();
/** A profile whose storage goes with its tabs. */
const ISOLADO = /^isolated:/;
let marcas = 0;
/** The list did not read: every site is closed until `ate`, and dirty until it is cleaned. */
let perdida: { readonly ate: number; readonly limpos: Set<string> } | null = null;
let porAvisar = false;
let logins: ReadonlyArray<Login> = [];
/** The clipboard belongs to the machine, so no profile pastes until then. */
let semColarAte = 0;
const aCorrer = new Map<string, Set<() => void>>();
let ficheiro: string | null = null;

// oxlint-disable-next-line effecttsgo/global-date -- runs inside the browser queue, outside Effect.
const agoraMs = () => Date.now();

/** Um `BrowserControlInterrupted` chegava ao agente só com o texto fixo do seu motivo. */
const recusar = (message: string) =>
  new ServerBrowserOperationError({ tag: "PreviewAutomationExecutionError", message });

/** Every origin a tab shows, frames included. */
const origensDe = (aba: Aba): ReadonlySet<string> => {
  const principal = aba.pagina.mainFrame();
  const origens = new Set([origemDaJanela(principal.url())]);
  for (const moldura of aba.pagina.frames()) {
    if (moldura === principal) continue;
    const origem = origemDaJanela(moldura.url());
    if (origem !== TODOS) origens.add(origem);
    else for (const vista of aba.molduras) origens.add(vista);
  }
  return origens;
};

/** `ambito` is one origin, or a whole site as `siteDe` names it. */
const toca = (origens: ReadonlySet<string>, ambito: string) =>
  origens.has(TODOS) ||
  origens.has(ambito) ||
  [...origens].some((origem) => siteDe(origem) === ambito);

/** `toca` without the windows that have no address of their own. */
const mostraOSite = (origens: ReadonlySet<string>, ambito: string) =>
  [...origens].some((origem) => origem === ambito || siteDe(origem) === ambito);

const paginaAberta = (login: Login) =>
  login.aEscrever ||
  [...abas.values()].some(
    ({ perfil, documento }) => perfil === login.perfil && login.documentos.has(documento),
  );

/** How the agent finds a tab: by its id when it is one of its own chat. */
const ondeEsta = (chave: string, visto: string): string => {
  if (chave === visto) return "this tab";
  const [chat, separador] = chave.split("\u0000");
  return chat === visto.split("\u0000")[0] ? `tab ${separador}` : "a tab of another chat";
};

const limparPrazos = () => {
  const agora = agoraMs();
  for (const [perfil, origens] of sites) {
    for (const [origem, { ate }] of origens) if (ate <= agora) origens.delete(origem);
    if (origens.size === 0) sites.delete(perfil);
  }
  for (const [perfil, origens] of semScripts) {
    for (const [origem, ate] of origens) if (ate <= agora) origens.delete(origem);
    if (origens.size === 0) semScripts.delete(perfil);
  }
  if (logins.every(({ ate }) => ate > agora)) return;
  for (const { ate, documentos } of logins)
    if (ate <= agora) for (const [documento, chave] of documentos) selar(chave, documento, ate);
  logins = logins.filter(({ ate }) => ate > agora);
};

const selar = (chave: string, documento: string, ate: number) => {
  const daAba = documentosSelados.get(chave) ?? new Map();
  documentosSelados.set(chave, daAba.set(documento, { deAntes: false, ate }));
};

const tudoFechadoAte = () => (perdida !== null && perdida.ate > agoraMs() ? perdida.ate : null);

/** Why what this tab shows is closed, without asking the page; null when it is not. */
const fechoDaAba = (chave: string, aba: Aba): Fecho | null => {
  limparPrazos();
  const tudo = tudoFechadoAte();
  if (tudo !== null) return { deAntes: true, porque: LISTA_ESTRAGADA(tudo) };
  const doPerfil = sites.get(aba.perfil);
  if (doPerfil === undefined && logins.length === 0) return null;
  const origens = origensDe(aba);
  const daAba = [...(doPerfil ?? [])].filter(([origem]) => toca(origens, origem));
  if (daAba.length > 0) {
    const ate = Math.max(...daAba.map(([, { ate }]) => ate));
    return {
      deAntes: daAba.some(([, { deAntes }]) => deAntes),
      porque: daAba.some(([origem]) => mostraOSite(origens, origem))
        ? SITE_FECHADO(ate)
        : SEM_SITE(ate),
    };
  }
  const login = logins.find(
    (um) => um.perfil === aba.perfil && toca(origens, um.origem) && paginaAberta(um),
  );
  return login === undefined ? null : { deAntes: false, porque: porqueDoLogin(login, chave) };
};

const porqueDoLogin = (login: Login, visto: string) => {
  if (login.aEscrever) return PASSWORD_A_ENTRAR;
  const comEla = [...abas].filter(
    ([, { perfil, documento }]) => perfil === login.perfil && login.documentos.has(documento),
  );
  const [chave] = comEla.find(([outra]) => outra === visto) ?? comEla[0] ?? [login.chave];
  return PASSWORD_ABERTA(ondeEsta(chave, visto), login.ate);
};

/** Until when scripts are off on what this tab shows, with its pages open again; null when they run. */
const scriptsFechadosAte = (aba: Aba): number | null => {
  limparPrazos();
  const doPerfil = semScripts.get(aba.perfil);
  if (doPerfil === undefined && logins.length === 0) return null;
  const origens = origensDe(aba);
  const prazos = [
    ...[...(doPerfil ?? [])].filter(([origem]) => toca(origens, origem)).map(([, ate]) => ate),
    ...logins
      .filter((login) => login.perfil === aba.perfil && toca(origens, siteDe(login.origem)))
      .map(({ ate }) => ate),
  ];
  return prazos.length === 0 ? null : Math.max(...prazos);
};

/** A window this one can reach into, on this site, still open where the vault wrote. */
const seladaAoLado = (chave: string, aba: Aba): string | undefined => {
  if (documentosSelados.size === 0) return undefined;
  const origens = origensDe(aba);
  return [...abas].find(
    ([outra, irma]) =>
      outra !== chave &&
      irma.grupo === aba.grupo &&
      documentosSelados.get(outra)?.has(irma.documento) === true &&
      [...origensDe(irma)].some((origem) => origem === TODOS || toca(origens, siteDe(origem))),
  )?.[0];
};

const porqueSemScripts = (chave: string, aba: Aba): string | null => {
  const ate = scriptsFechadosAte(aba);
  if (ate !== null) {
    const origens = origensDe(aba);
    return origens.size === 1 && origens.has(TODOS) ? SEM_SITE(ate) : SCRIPTS_FECHADOS(ate);
  }
  const irma = seladaAoLado(chave, aba);
  return irma === undefined ? null : SELADA_AO_LADO(ondeEsta(irma, chave));
};

/** Whether what this tab shows is closed to the agent now, without asking the page. */
export const abaFechada = (chave: string): boolean => {
  const aba = abas.get(chave);
  return (
    aba !== undefined &&
    (fechoDaAba(chave, aba) !== null || documentosSelados.get(chave)?.has(aba.documento) === true)
  );
};

/** For a tab this server only knows by its address, where any profile counts. */
export const enderecoFechado = (chave: string, url: string): boolean => {
  if (abas.has(chave) && abaFechada(chave)) return true;
  if (tudoFechadoAte() !== null) return true;
  limparPrazos();
  const origem = origemDaJanela(url);
  const perfil = abas.get(chave)?.perfil;
  return (
    [...sites].some(
      ([outro, fechados]) =>
        (perfil === undefined || outro === perfil) &&
        [...fechados.keys()].some((ambito) => ambito === origem || ambito === siteDe(origem)),
    ) ||
    logins.some(
      (login) =>
        (perfil === undefined || login.perfil === perfil) &&
        login.origem === origem &&
        paginaAberta(login),
    )
  );
};

/** Stops what is running on every tab that just closed. */
const pararOQueFechou = () => {
  for (const [chave, aba] of abas) {
    if (!abasSeladas.has(chave) && !abaFechada(chave)) continue;
    aba.aoFechar?.();
    for (const parar of aCorrer.get(chave) ?? []) parar();
  }
};

const Guardado = Schema.Struct({
  sites: Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.Finite])),
  documentos: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  scripts: Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.Array(Schema.String)])),
  semScripts: Schema.optionalKey(
    Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.Finite])),
  ),
  sujos: Schema.optionalKey(
    Schema.Array(Schema.Tuple([Schema.String, Schema.String, Schema.Finite])),
  ),
  perdida: Schema.optionalKey(
    Schema.Struct({ ate: Schema.Finite, limpos: Schema.Array(Schema.String) }),
  ),
});
type Guardado = typeof Guardado.Type;
const lerGuardado = Schema.decodeUnknownSync(Schema.fromJsonString(Guardado));
/** A closed tab is forgotten only by the server that saw it close. */
const MAX_LEMBRADOS = 200;
let lembrados: Pick<Guardado, "documentos" | "scripts"> = { documentos: [], scripts: [] };

/**
 * Only addresses, page ids and times, never a value: a page can outlive this server, in the desktop app
 * or in what a profile keeps. Throws when it does not reach the disk, so nothing is written on the page.
 */
const guardar = () => {
  if (ficheiro === null) return;
  const guardado: Guardado = {
    sites: [
      ...[...sites].flatMap(([perfil, origens]) =>
        [...origens].map(([origem, { ate }]) => [perfil, origem, ate] as const),
      ),
      ...logins
        .filter(({ limpo }) => !limpo)
        .map(({ perfil, origem, ate }) => [perfil, origem, ate] as const),
    ],
    semScripts: [
      ...[...semScripts].flatMap(([perfil, origens]) =>
        [...origens].map(([origem, ate]) => [perfil, origem, ate] as const),
      ),
      ...logins.map(({ perfil, origem, ate }) => [perfil, siteDe(origem), ate] as const),
    ],
    sujos: [...sujos].flatMap(([perfil, origens]) =>
      [...origens].map(([origem, { em }]) => [perfil, origem, em] as const),
    ),
    ...(perdida === null ? {} : { perdida: { ate: perdida.ate, limpos: [...perdida.limpos] } }),
    documentos: [
      ...lembrados.documentos,
      ...[...documentosSelados].flatMap(([chave, documentos]) =>
        [...documentos.keys()].map((documento) => [chave, documento] as const),
      ),
      // Going back to it in a tab that outlives this server brings the password back.
      ...logins.flatMap(({ documentos }) =>
        [...documentos].flatMap(([documento, chave]) =>
          abas.get(chave)?.duraMais ? [[chave, documento] as const] : [],
        ),
      ),
    ].slice(-MAX_LEMBRADOS),
    scripts: [
      ...lembrados.scripts,
      ...[...abas].flatMap(([chave, aba]) =>
        aba.duraMais
          ? [...aba.comScripts].map(
              ([documento, origens]) => [chave, documento, [...origens]] as const,
            )
          : [],
      ),
    ].slice(-MAX_LEMBRADOS),
  };
  try {
    NodeFS.writeFileSync(`${ficheiro}.tmp`, JSON.stringify(guardado), { mode: 0o600 });
    NodeFS.renameSync(`${ficheiro}.tmp`, ficheiro);
  } catch {
    throw recusar(
      "Joca Studio could not write its list of sites with saved data, so this was not done.",
    );
  }
};

/**
 * Reads what an earlier run of this server closed, and notes there what this one closes. A list that is
 * there and does not read closes every site; one that is not there is a first start.
 */
export const lembrarEm = (caminho: string): void => {
  ficheiro = caminho;
  let lido: Guardado;
  try {
    lido = lerGuardado(NodeFS.readFileSync(caminho, "utf8"));
  } catch (cause) {
    if ((cause as { readonly code?: unknown }).code === "ENOENT") return;
    perdida = { ate: agoraMs() + JOCA_SEGREDOS_TTL_MS, limpos: new Set() };
    semColarAte = perdida.ate;
    porAvisar = true;
    try {
      // So that a second restart does not find a list that reads and says nothing.
      guardar();
    } catch {
      // It stays as it is, and the next start closes everything again.
    }
    return;
  }
  for (const [perfil, origem, ate] of lido.sites) {
    const origens = sites.get(perfil) ?? new Map();
    sites.set(perfil, origens.set(origem, { ate, deAntes: true }));
    semColarAte = Math.max(semColarAte, ate);
  }
  for (const [perfil, origem, ate] of lido.semScripts ?? []) {
    fecharScripts(perfil, origem, ate);
    semColarAte = Math.max(semColarAte, ate);
  }
  for (const [perfil, origem, em] of lido.sujos ?? [])
    // Its tabs are long gone, and the list would only grow.
    if (!ISOLADO.test(perfil) || em + JOCA_SEGREDOS_TTL_MS > agoraMs()) sujar(perfil, origem, em);
  if (lido.perdida !== undefined) {
    perdida = { ate: lido.perdida.ate, limpos: new Set(lido.perdida.limpos) };
    semColarAte = Math.max(semColarAte, perdida.ate);
  }
  lembrados = { documentos: lido.documentos, scripts: lido.scripts };
  limparPrazos();
};

/** True once after a start whose list did not read, for whoever tells the owner. */
export const listaPorAvisar = (): boolean => {
  const avisar = porAvisar;
  porAvisar = false;
  return avisar;
};

const fecharScripts = (perfil: string, origem: string, ate: number) => {
  const doPerfil = semScripts.get(perfil) ?? new Map<string, number>();
  const site = siteDe(origem);
  semScripts.set(perfil, doPerfil.set(site, Math.max(ate, doPerfil.get(site) ?? 0)));
};

const chaveDoSite = (perfil: string, origem: string) => `${perfil}\u0000${origem}`;

/** Returns whether the mark is new. */
const sujar = (perfil: string, origem: string, em: number): boolean => {
  const doPerfil = sujos.get(perfil) ?? new Map();
  const nova = !doPerfil.has(origem);
  sujos.set(perfil, doPerfil.set(origem, { marca: ++marcas, em }));
  return nova;
};

/** Where on these sites an agent's script may have left something, with the origins asked for. */
const porLimpar = (chave: string, origens: ReadonlyArray<string>): ReadonlyArray<string> => {
  const perfil = abas.get(chave)?.perfil ?? chave;
  const sujas = [...(sujos.get(perfil)?.keys() ?? [])].filter((suja) =>
    origens.some((origem) => mesmoSite(suja, origem)),
  );
  if (sujas.length > 0) return [...new Set([...origens, ...sujas])];
  return [...new Set(origens)].filter(
    (origem) =>
      perdida !== null && !ISOLADO.test(perfil) && !perdida.limpos.has(chaveDoSite(perfil, origem)),
  );
};

/** Called in the step that writes: nothing an agent's script left can read these origins. */
export const siteLimpo = (chave: string, origens: ReadonlyArray<string>): boolean =>
  !haScripts(chave, origens) && porLimpar(chave, origens).length === 0;

/**
 * Called just before writing, on a site that was cleaned: a worker its clean page did not start marks the
 * site again, and so does no answer. `siteLimpo` then says no.
 */
export const confirmarSite = async (
  chave: string,
  origens: ReadonlyArray<string>,
  trabalhadorNovo: (origens: ReadonlyArray<string>) => Promise<boolean>,
): Promise<void> => {
  if (!(await trabalhadorNovo(origens).catch(() => true))) return;
  const perfil = abas.get(chave)?.perfil ?? chave;
  for (const origem of origens) sujar(perfil, origem, agoraMs());
  recusou(chave, origens, true);
  guardar();
};

const recusasDe = (chave: string, origens: ReadonlyArray<string>) =>
  recusas.get(chaveDoSite(abas.get(chave)?.perfil ?? chave, origens[0]!)) ?? {
    vezes: 0,
    trabalhador: false,
  };

const recusou = (chave: string, origens: ReadonlyArray<string>, trabalhador = false) => {
  const antes = recusasDe(chave, origens);
  const agora =
    trabalhador && !antes.trabalhador
      ? { vezes: 1, trabalhador }
      : { ...antes, vezes: antes.vezes + 1 };
  recusas.set(chaveDoSite(abas.get(chave)?.perfil ?? chave, origens[0]!), agora);
  return agora;
};

const esquecerRecusas = (perfil: string, origens: ReadonlyArray<string>): void => {
  for (const origem of origens) recusas.delete(chaveDoSite(perfil, origem));
};

/** Refused twice in a row for a worker of the site, not for a script: trying again does not help. */
export const siteTeimoso = (chave: string, origens: ReadonlyArray<string>): boolean => {
  const { vezes, trabalhador } = recusasDe(chave, origens);
  return trabalhador && vezes > 1;
};

/** Why nothing was written when `siteLimpo` says no just before it. */
export const porqueNaoEscreve = (chave: string, origens: ReadonlyArray<string>): string =>
  siteTeimoso(chave, origens)
    ? SITE_TEIMOSO
    : recusasDe(chave, origens).trabalhador
      ? TRABALHADOR_NOVO
      : SCRIPTS_ANTES;

/** The other tabs that could still run what a script left on these origins, or write it back. */
const outrasNoSite = (chave: string, origens: ReadonlyArray<string>): ReadonlyArray<string> => {
  const esta = abas.get(chave);
  return [...abas].flatMap(([outra, aba]) => {
    if (outra === chave || aba.perfil !== esta?.perfil) return [];
    const mostra = origensDe(aba);
    const deixadas = aba.comScripts.get(aba.documento);
    return origens.some(
      (origem) =>
        [...mostra].some((outra) => mesmoSite(outra, origem)) ||
        (deixadas !== undefined && toca(deixadas, siteDe(origem))),
    ) ||
      (mostra.has(TODOS) && aba.grupo === esta?.grupo)
      ? [outra]
      : [];
  });
};

/**
 * Null when saved data can be entered on these origins. Otherwise why not, after `limpar` cleared the site
 * and opened the page again: the page that was open could itself come from a file a script changed.
 */
export const prepararSite = async (
  chave: string,
  origens: ReadonlyArray<string>,
  limpar: (origens: ReadonlyArray<string>) => Promise<void>,
): Promise<string | null> => {
  if (siteLimpo(chave, origens)) return null;
  const outras = () => {
    const ondes = outrasNoSite(chave, origens).map((outra) => ondeEsta(outra, chave));
    return ondes.length === 0 ? null : OUTRAS_ABAS([...new Set(ondes)]);
  };
  const antes = outras();
  if (antes !== null) return antes;
  const perfil = abas.get(chave)?.perfil ?? chave;
  const aLimpar = porLimpar(chave, origens).map(
    (origem) => [origem, sujos.get(perfil)?.get(origem)?.marca] as const,
  );
  try {
    await limpar(aLimpar.map(([origem]) => origem));
    // One that got there meanwhile opened from what was not clean yet.
    const depois = outras();
    if (depois !== null) return depois;
    for (const [origem, marca] of aLimpar) {
      if (sujos.get(perfil)?.get(origem)?.marca !== marca) continue;
      sujos.get(perfil)?.delete(origem);
      perdida?.limpos.add(chaveDoSite(perfil, origem));
    }
    guardar();
  } catch {
    return recusou(chave, origens).vezes > 1 ? NAO_SE_LIMPA : LIMPEZA_FALHOU;
  }
  recusou(chave, origens);
  return siteTeimoso(chave, origens) ? SITE_TEIMOSO : SITE_LIMPO;
};

export const selarAba = (chave: string): void => {
  abasSeladas.add(chave);
  pararOQueFechou();
};

export const abrirAba = (chave: string): void => {
  abasSeladas.delete(chave);
};

/** Closes a page for as long as it stays open. */
export const selarDocumento = (
  chave: string,
  loaderId: string,
  ateMs = agoraMs() + JOCA_SEGREDOS_TTL_MS,
): void => {
  selar(chave, loaderId, ateMs);
  guardar();
  pararOQueFechou();
};

/**
 * Closes these sites for every tab of the profile, before anything is written on them. With `"endereco"`
 * only scripts close on the rest of the domain.
 */
export const selarOrigens = (
  chave: string,
  origens: ReadonlyArray<string>,
  ateMs: number,
  onde: "dominio" | "endereco" = "dominio",
): void => {
  const perfil = abas.get(chave)?.perfil ?? chave;
  const doPerfil = sites.get(perfil) ?? new Map();
  sites.set(perfil, doPerfil);
  esquecerRecusas(perfil, origens);
  for (const origem of origens) {
    fecharScripts(perfil, origem, ateMs);
    const ambito = onde === "dominio" ? siteDe(origem) : origem;
    const antes = doPerfil.get(ambito);
    doPerfil.set(ambito, {
      ate: Math.max(ateMs, antes?.ate ?? 0),
      deAntes: antes?.deAntes ?? false,
    });
  }
  semColarAte = Math.max(semColarAte, ateMs);
  guardar();
  pararOQueFechou();
};

/**
 * The same for a password, but only while a page it was entered in is open; scripts wait for the
 * deadline. Returns what is called
 * when the entry ends: with the page it ended in, or `"nada"` when nothing was written.
 */
export const selarLogin = (
  chave: string,
  origem: string,
  password: string,
  ateMs: number,
): ((fim: string | null | "nada") => void) => {
  const aba = abas.get(chave);
  const login: Login = {
    perfil: aba?.perfil ?? chave,
    chave,
    origem,
    ate: ateMs,
    password,
    documentos: new Map(aba?.documento ? [[aba.documento, chave]] : []),
    aEscrever: true,
    limpo: false,
  };
  logins = [...logins, login];
  esquecerRecusas(login.perfil, [origem]);
  semColarAte = Math.max(semColarAte, ateMs);
  guardar();
  pararOQueFechou();
  return (fim) => {
    if (fim === "nada") {
      logins = logins.filter((outro) => outro !== login);
      guardar();
      return;
    }
    // Which page took it is not known, so nothing says when that page is gone.
    if (fim === null) selarOrigens(chave, [origem], ateMs, "endereco");
    else login.documentos.set(fim, chave);
    login.aEscrever = false;
  };
};

/** What a script left behind can live on in a window of its site that this one opened, or opened it. */
const passarAsIrmas = (chave: string, aba: Aba) => {
  const deixadas = aba.comScripts.get(aba.documento);
  if (deixadas === undefined) return;
  for (const [outra, irma] of abas) {
    if (outra === chave || irma.grupo !== aba.grupo) continue;
    const origens = origensDe(irma);
    if (!deixadas.has(TODOS) && ![...deixadas].some((origem) => toca(origens, siteDe(origem))))
      continue;
    juntarScripts(irma, deixadas);
  }
};

const juntarScripts = (aba: Aba, origens: Iterable<string>) => {
  const antes = aba.comScripts.get(aba.documento);
  const agora = new Set([...(antes ?? []), ...origens]);
  aba.comScripts.set(aba.documento, agora);
  const novas = sujarOndeChega(aba, agora);
  if (novas || (aba.duraMais && agora.size !== antes?.size)) guardar();
};

/** Marks every site these scripts can reach. True when one was not marked yet. */
const sujarOndeChega = (aba: Aba, origens: ReadonlySet<string>): boolean => {
  // Addresses of one domain can open to one another, so the ones this group showed count too.
  const chegadas = [
    ...[...aba.sitesDoGrupo].filter((origem) => toca(origens, siteDe(origem))),
    ...[...origens].filter((origem) => origem !== TODOS),
  ];
  esquecerRecusas(aba.perfil, chegadas);
  return chegadas.map((origem) => sujar(aba.perfil, origem, agoraMs())).includes(true);
};

/** Follows a tab from when it opens, by the loader id of its document: one from the cache keeps its own. */
export const seguirAba = (
  chave: string,
  aba: {
    readonly perfil: string;
    readonly pagina: Pick<Page, "frames" | "mainFrame">;
    readonly abertaPor?: string | undefined;
    /** Its pages can outlive this server. */
    readonly duraMais?: boolean;
    /** A dialog is open in it, so its page cannot answer. */
    readonly temAviso?: () => boolean;
    readonly procurar?: Aba["procurar"];
    readonly aoFechar?: Aba["aoFechar"];
    readonly textos?: Aba["textos"];
    readonly ilegivel?: Aba["ilegivel"];
    readonly mudancas?: Aba["mudancas"];
  },
): void => {
  const antes = abas.get(chave);
  const { abertaPor } = aba;
  const destaAba = ([dona]: readonly [string, ...ReadonlyArray<unknown>]) => dona === chave;
  const nova: Aba = {
    perfil: aba.perfil,
    pagina: aba.pagina,
    procurar: aba.procurar,
    temAviso: aba.temAviso ?? (() => false),
    aoFechar: aba.aoFechar,
    textos: aba.textos,
    ilegivel: aba.ilegivel,
    mudancas: aba.mudancas,
    ultimaMudanca: undefined,
    duraMais: aba.duraMais ?? false,
    grupo:
      antes?.grupo ?? (abertaPor === undefined ? chave : (abas.get(abertaPor)?.grupo ?? abertaPor)),
    sitesDoGrupo:
      antes?.sitesDoGrupo ??
      (abertaPor === undefined ? undefined : abas.get(abertaPor)?.sitesDoGrupo) ??
      new Set(),
    documento: antes?.documento ?? "",
    comScripts:
      antes?.comScripts ??
      new Map(
        lembrados.scripts
          .filter(destaAba)
          .map(([, documento, origens]) => [documento, new Set(origens)]),
      ),
    molduras: antes?.molduras ?? new Set(),
    leituras: antes?.leituras ?? new Set(),
  };
  for (const [, documento] of lembrados.documentos.filter(destaAba))
    documentosSelados.set(
      chave,
      (documentosSelados.get(chave) ?? new Map()).set(documento, { deAntes: true, ate: 0 }),
    );
  const deOutra = (item: readonly [string, ...ReadonlyArray<unknown>]) => !destaAba(item);
  lembrados = {
    documentos: lembrados.documentos.filter(deOutra),
    scripts: lembrados.scripts.filter(deOutra),
  };
  abas.set(chave, nova);
  for (const moldura of aba.pagina.frames()) molduraNavegou(chave, moldura.url());
};

/** Any frame of the tab went somewhere, in this document or in another. */
export const molduraNavegou = (chave: string, url: string): void => {
  const aba = abas.get(chave);
  if (aba === undefined) return;
  const origem = origemDaJanela(url);
  for (const vistas of aba.leituras) vistas.add(origem);
  if (origem !== TODOS) {
    aba.molduras.add(origem);
    aba.sitesDoGrupo.add(origem);
  }
  if (abaFechada(chave)) pararOQueFechou();
};

export const documentoNovo = (chave: string, loaderId: string): void => {
  const aba = abas.get(chave);
  if (aba === undefined || aba.documento === loaderId) return;
  passarAsIrmas(chave, aba);
  aba.documento = loaderId;
  // One the browser kept comes back with the script in it.
  const deixadas = aba.comScripts.get(loaderId);
  if (deixadas !== undefined && sujarOndeChega(aba, deixadas)) guardar();
  for (const login of logins)
    if (login.aEscrever && login.chave === chave) login.documentos.set(loaderId, chave);
  if (abaFechada(chave)) pararOQueFechou();
};

/** A page finished loading: once the password is gone, a restart no longer needs to close the site. */
export const paginaCarregou = (chave: string): void => {
  const aba = abas.get(chave);
  if (aba === undefined || logins.every(({ limpo }) => limpo)) return;
  if (fechoDaAba(chave, aba) === null) void passwordFicou(chave, aba).catch(() => {});
};

/**
 * Follows what a tab shows from now on, for `redigir`: a page left while it was being read still counts.
 * Call the result once, when the reading ended.
 */
export const seguirLeitura = (chave: string): (() => NoSite) => {
  const aba = abas.get(chave);
  if (aba === undefined) return () => () => true;
  const vistas = new Set(origensDe(aba));
  aba.leituras.add(vistas);
  return () => {
    aba.leituras.delete(vistas);
    for (const origem of origensDe(aba)) vistas.add(origem);
    return (site) => toca(vistas, site);
  };
};

export const largarAba = (chave: string): void => {
  const aba = abas.get(chave);
  if (aba !== undefined) passarAsIrmas(chave, aba);
  abas.delete(chave);
};

/** Called in the same step that starts a script, and again when it ends: the page may have changed. */
export const marcarScript = (chave: string): void => {
  const aba = abas.get(chave);
  if (aba !== undefined) juntarScripts(aba, [origemDaJanela(aba.pagina.mainFrame().url())]);
};

/** Whether something an agent's script left can still read what is entered on these origins. */
export const haScripts = (chave: string, origens: ReadonlyArray<string>): boolean => {
  const perfil = abas.get(chave)?.perfil;
  return [...abas.values()].some((aba) => {
    if (aba.perfil !== perfil) return false;
    const deixadas = aba.comScripts.get(aba.documento);
    return deixadas !== undefined && origens.some((origem) => toca(deixadas, siteDe(origem)));
  });
};

/** In the step that starts a script: nothing can close the site in between. */
export const recusarScriptEmSiteFechado = (chave: string): void => {
  const aba = abas.get(chave);
  if (aba === undefined) return;
  const fecho = fechoDaAba(chave, aba);
  if (fecho !== null) throw recusar(fecho.porque);
  if (abaFechada(chave)) throw recusar(PAGINA_FECHADA);
  const porque = porqueSemScripts(chave, aba);
  if (porque !== null) throw recusar(porque);
};

/** Whether the page shows now what the vault entered, wherever it is; null without an answer. */
const mostraSegredo = async (aba: Aba): Promise<boolean | null> => {
  if (!haSegredos(agoraMs())) return false;
  if (aba.temAviso() || aba.textos === undefined) return null;
  try {
    const textos = await aba.textos();
    const origens = origensDe(aba);
    const noSite = (site: string) => toca(origens, site);
    const mostra = textos.some((texto) => temSegredo(texto, agoraMs(), noSite));
    // Whatever is being recorded has it by now.
    if (mostra) aba.aoFechar?.();
    return mostra;
  } catch {
    return null;
  }
};

/** On a site where the vault wrote, whether it is a document whose text cannot be read; null without an answer. */
const mostraIlegivel = async (aba: Aba): Promise<boolean | null> => {
  if (aba.ilegivel === undefined || scriptsFechadosAte(aba) === null) return false;
  if (aba.temAviso()) return null;
  try {
    const ilegivel = await aba.ilegivel();
    if (ilegivel) aba.aoFechar?.();
    return ilegivel;
  } catch {
    return null;
  }
};

/**
 * Whether a frame recorded from this tab can be kept: asked after it was drawn. `"mudou"` says the page
 * shows nothing now but changed since the last time it was asked, so the frame may show what already left.
 */
export const verQuadro = async (chave: string): Promise<"sim" | "nao" | "mudou"> => {
  const aba = abas.get(chave);
  if (aba === undefined) return "sim";
  if (!haSegredos(agoraMs()) && scriptsFechadosAte(aba) === null) return "sim";
  // Read before the text: what changes after it counts for the next frame.
  const mudancas = await (aba.mudancas?.() ?? Promise.resolve("")).catch(() => undefined);
  const antes = aba.ultimaMudanca;
  aba.ultimaMudanca = mudancas;
  if ((await mostraIlegivel(aba)) !== false || (await mostraSegredo(aba)) !== false) {
    aba.ultimaMudanca = undefined;
    return "nao";
  }
  return mudancas !== undefined && mudancas === antes ? "sim" : "mudou";
};

const fechoDoQueMostra = async (aba: Aba): Promise<Fecho | null> => {
  const ilegivel = await mostraIlegivel(aba);
  if (ilegivel) return { deAntes: false, porque: PAGINA_ILEGIVEL, aviso: PAGINA_ILEGIVEL };
  const mostra = ilegivel === null ? null : await mostraSegredo(aba);
  if (mostra === false) return null;
  const porque = mostra ? PAGINA_TAPADA : aba.temAviso() ? AVISO_AQUI : PAGINA_CALADA;
  return { deAntes: false, porque };
};

/**
 * A password whose page is gone can still be in a field that came back or in what the site keeps, in any
 * tab of the profile. Returns why this page stays closed; without an answer it stays closed too.
 */
const passwordFicou = async (chave: string, aba: Aba): Promise<Fecho | null> => {
  const origens = origensDe(aba);
  for (const login of logins) {
    if (login.perfil !== aba.perfil || !toca(origens, login.origem)) continue;
    const doSite = [...abas].filter(
      ([, outra]) => outra.perfil === login.perfil && toca(origensDe(outra), login.origem),
    );
    const achados = await Promise.all(
      doSite.map(async ([qual, outra]) => ({
        qual,
        aviso: outra.temAviso(),
        documento: outra.documento,
        // Without a way to look, it counts as there. A dialog would only make this wait.
        onde: await (
          outra.temAviso() || outra.procurar === undefined
            ? Promise.reject(new Error("no answer"))
            : outra.procurar(login.password)
        ).catch(() => "sem resposta" as const),
      })),
    );
    if (achados.some(({ onde }) => onde === "guardada")) {
      selarOrigens(login.chave, [login.origem], login.ate, "endereco");
      return { deAntes: false, porque: SITE_FECHADO(login.ate) };
    }
    for (const { onde, documento, qual } of achados)
      if (onde === "campo") login.documentos.set(documento, qual);
    const achado =
      achados.find(({ onde }) => onde === "campo") ?? achados.find(({ onde }) => onde !== null);
    if (achado === undefined) {
      if (!login.limpo && !paginaAberta(login)) {
        login.limpo = true;
        guardar();
      }
      continue;
    }
    if (login.limpo) {
      login.limpo = false;
      guardar();
    }
    const la = ondeEsta(achado.qual, chave);
    if (achado.onde === "campo") return { deAntes: false, porque: PASSWORD_ABERTA(la, login.ate) };
    return { deAntes: false, porque: achado.aviso ? AVISO_ABERTO(la) : SEM_RESPOSTA(la) };
  }
  return null;
};

const teclasDe = (pedido: { readonly key?: unknown; readonly modifiers?: unknown }) =>
  // A key can carry its own modifiers: `Control+C`.
  [
    ...(Array.isArray(pedido.modifiers) ? pedido.modifiers : []),
    ...String(pedido.key).split("+"),
  ].map((tecla) => String(tecla).trim().toLowerCase());

const copia = (pedido: { readonly key?: unknown; readonly modifiers?: unknown }) => {
  const teclas = teclasDe(pedido);
  const tem = (...nomes: ReadonlyArray<string>) => nomes.some((nome) => teclas.includes(nome));
  const comando = teclas.some((tecla) => /^(?:control|meta)/.test(tecla));
  return (
    tem("copy", "cut") ||
    (comando && tem("c", "x", "keyc", "keyx", "insert", "numpad0")) ||
    (teclas.some((tecla) => tecla.startsWith("shift")) && tem("delete", "numpaddecimal"))
  );
};

const cola = (pedido: { readonly key?: unknown; readonly modifiers?: unknown }) => {
  const teclas = teclasDe(pedido);
  const comando = teclas.some((tecla) => /^(?:control|meta)/.test(tecla));
  return (
    teclas.includes("paste") ||
    (comando && (teclas.includes("v") || teclas.includes("keyv"))) ||
    (teclas.some((tecla) => tecla.startsWith("shift")) &&
      (teclas.includes("insert") || teclas.includes("numpad0")))
  );
};

type Regra =
  /** Tells only the state of a tab, which shows no more than the site (`abaFechada`). */
  | "estado"
  /** Reads the page: closed, it is refused. */
  | "recusada"
  /** Reads the page: closed, it goes without pictures, values, console or network. */
  | "semValores"
  /** Acts on the page: closed, it takes only element refs, as a free selector asks about the value. */
  | "soRefs";

/** Every operation of the browser. One missing here does not compile, and is refused. */
export const OPERACOES: Readonly<Record<PreviewAutomationOperation, Regra>> = {
  status: "estado",
  open: "estado",
  navigate: "estado",
  resize: "estado",
  setColorScheme: "estado",
  dialog: "estado",
  close: "estado",
  // Writes, and returns only the user name.
  fillLogin: "estado",
  // What it recorded was dropped if the site closed (`aoFechar`).
  recordingStop: "estado",
  recordingStart: "recusada",
  evaluate: "recusada",
  drag: "recusada",
  snapshot: "semValores",
  waitFor: "soRefs",
  press: "soRefs",
  click: "soRefs",
  hover: "soRefs",
  select: "soRefs",
  upload: "soRefs",
  type: "soRefs",
  scroll: "soRefs",
};

interface Pedido {
  readonly chave: string;
  readonly operation: PreviewAutomationOperation;
  readonly pedido?: unknown;
  /** Absent before the tab is known: only a sealed tab is refused then. */
  readonly documentoAtual?: () => Promise<string | null>;
}
export interface SemValores {
  readonly pixelsRequired: false;
  /** What was entered is not known any more, so no text of the page can be cleaned. */
  readonly semTexto?: true;
  readonly aviso?: string;
}

const estadoDaPagina = async (
  input: Pedido,
  documentoAtual: () => Promise<string | null>,
): Promise<Fecho | null> => {
  const { chave, operation } = input;
  limparPrazos();
  const aba = abas.get(chave);
  // What a person would see there explains more than which site it is.
  const comAviso = async (fecho: Fecho): Promise<Fecho> =>
    aba !== undefined && OPERACOES[operation] !== "soRefs" && (await mostraIlegivel(aba)) === true
      ? { ...fecho, porque: PAGINA_ILEGIVEL, aviso: PAGINA_ILEGIVEL }
      : fecho;
  const selados = documentosSelados.get(chave);
  if (selados !== undefined || logins.length > 0) {
    const documento = (await documentoAtual().catch(() => null)) ?? null;
    if (documento !== null) documentoNovo(chave, documento);
    if (selados !== undefined && (documento === null || selados.has(documento))) {
      const doSite = aba === undefined ? null : fechoDaAba(chave, aba);
      const selo = documento === null ? undefined : selados.get(documento);
      return {
        deAntes:
          doSite?.deAntes === true ||
          (selo !== undefined && (selo.deAntes || selo.ate <= agoraMs())),
        porque: doSite?.porque ?? PAGINA_FECHADA,
      };
    }
  }
  if (aba === undefined) return null;
  const daAba = fechoDaAba(chave, aba);
  const fecho =
    (daAba === null ? null : await comAviso(daAba)) ??
    (logins.length > 0 ? await passwordFicou(chave, aba) : null) ??
    // What a closed page accepts does not need the answer.
    (OPERACOES[operation] === "soRefs" && soComRefs(input) && !copiaAgora(input)
      ? null
      : await fechoDoQueMostra(aba));
  if (fecho !== null || operation !== "evaluate") return fecho;
  const porque = porqueSemScripts(chave, aba);
  return porque === null ? null : { deAntes: false, porque };
};

const copiaAgora = ({ operation, pedido }: Pedido) => operation === "press" && copia(pedido ?? {});

/** Lança se a operação não pode correr agora; devolve como lê uma página fechada. */
export const guardaDoCofre = async (input: Pedido): Promise<SemValores | undefined> => {
  const { chave, operation } = input;
  if (operation === "status") return undefined;
  if (abasSeladas.has(chave)) throw recusar(ABA_SELADA);
  const regra: Regra | undefined = OPERACOES[operation];
  if (regra === undefined) throw recusar(OPERACAO_DESCONHECIDA);
  if (input.documentoAtual === undefined || regra === "estado") return undefined;
  const pedido = (input.pedido ?? {}) as Readonly<Record<string, unknown>>;
  if (operation === "press" && semColarAte > agoraMs() && cola(pedido))
    throw recusar(SEM_COLAR(semColarAte));
  const fecho = await estadoDaPagina(input, input.documentoAtual);
  if (fecho === null) return undefined;
  if (regra === "semValores")
    return {
      pixelsRequired: false,
      ...(fecho.deAntes ? { semTexto: true } : {}),
      ...(fecho.aviso === undefined ? {} : { aviso: fecho.aviso }),
    };
  if (regra === "recusada" || copiaAgora(input)) throw recusar(fecho.porque);
  if (!soComRefs(input)) throw recusar(`${SO_REFS} ${fecho.porque}`);
  return undefined;
};

/**
 * Corre uma operação sob a regra: pergunta antes, larga-a no instante em que a página fecha (esperar pelo
 * fim já dizia ao agente quando a condição se cumpriu) e volta a perguntar antes de dar o resultado.
 */
export const correrSobGuarda = async <A>(
  input: Pedido & { readonly documentoAtual: () => Promise<string | null> },
  correr: (fechada: SemValores | undefined) => Promise<A>,
): Promise<A> => {
  const { chave, operation } = input;
  const fechada = await guardaDoCofre(input);
  if (OPERACOES[operation] === "estado") return correr(undefined);
  const fechou = Promise.withResolvers<never>();
  fechou.promise.catch(() => {});
  // Already closed, it runs under those limits, and only an entry in this very tab stops it.
  const parar = () => {
    if (abasSeladas.has(chave)) fechou.reject(recusar(ABA_SELADA));
    else if (fechada === undefined && !aceitaFechada) fechou.reject(recusar(FECHOU_A_MEIO));
  };
  // What would be accepted on a closed page goes on.
  const aceitaFechada = OPERACOES[operation] === "soRefs" && soComRefs(input);
  const daAba = aCorrer.get(chave) ?? new Set();
  aCorrer.set(chave, daAba.add(parar));
  const confirmar = async () => {
    if (abasSeladas.has(chave)) throw recusar(ABA_SELADA);
    if (
      fechada === undefined &&
      !aceitaFechada &&
      (await estadoDaPagina(input, input.documentoAtual)) !== null
    )
      throw recusar(FECHOU_A_MEIO);
  };
  try {
    const resultado = await Promise.race([correr(fechada), fechou.promise]);
    // An action by a free selector that worked says only that it matched before the site closed.
    if (OPERACOES[operation] !== "soRefs" || operation === "waitFor") await confirmar();
    return resultado;
  } catch (cause) {
    await confirmar();
    throw cause;
  } finally {
    daAba.delete(parar);
    if (daAba.size === 0) aCorrer.delete(chave);
  }
};

const soComRefs = ({ operation, pedido }: Pedido) => {
  const { locator, selector, text, urlIncludes } = (pedido ?? {}) as Readonly<
    Record<string, unknown>
  >;
  const alvo = locator ?? selector;
  return (
    (alvo === undefined || SO_REF.test(String(alvo))) &&
    (operation !== "waitFor" || text === undefined) &&
    urlIncludes === undefined
  );
};

/** Só para testes. */
export const limparGuarda = (): void => {
  abas.clear();
  abasSeladas.clear();
  documentosSelados.clear();
  sites.clear();
  semScripts.clear();
  sujos.clear();
  recusas.clear();
  perdida = null;
  porAvisar = false;
  aCorrer.clear();
  logins = [];
  semColarAte = 0;
  ficheiro = null;
  lembrados = { documentos: [], scripts: [] };
};
