// JOCA: USO — que partes da interface o dono abre: os ecrãs (o modelo da rota, nunca os ids), os
// painéis à direita (browser, ficheiros, terminal, PRs…) e a conversa por voz. Junta em lote e
// manda ao servidor deste computador de 30 em 30 s (`joca.usageRecord`), que grava no registo local.
import { JocaUsoEventoDaInterface, WS_METHODS } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";

import { connectionAtomRuntime } from "../../connection/runtime";
import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "../../hooks/useLocalStorage";
import { useRightPanelStore, type RightPanelSurface } from "../../rightPanelStore";
import { correrAqui } from "../assistente/avisos/rpc";

const INTERVALO_MS = 30_000;
const MAXIMO_EM_ESPERA = 500;

const registarCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:joca:usage-record",
  tag: WS_METHODS.jocaUsageRecord,
});

// What a reload or quit leaves unsent waits here and goes with the next start's first batch.
const CHAVE_PENDENTES = "joca:uso:pendentes";
const Pendentes = Schema.Array(JocaUsoEventoDaInterface);

const lerGuardados = (): JocaUsoEventoDaInterface[] => {
  try {
    const guardados = getLocalStorageItem(CHAVE_PENDENTES, Pendentes) ?? [];
    removeLocalStorageItem(CHAVE_PENDENTES);
    return [...guardados];
  } catch {
    return [];
  }
};

let pendentes: JocaUsoEventoDaInterface[] = lerGuardados();
let temporizador: ReturnType<typeof setTimeout> | undefined;

const guardarPendentes = () => {
  if (pendentes.length === 0) return;
  try {
    setLocalStorageItem(CHAVE_PENDENTES, pendentes.slice(-MAXIMO_EM_ESPERA), Pendentes);
  } catch {
    // Sem armazenamento local, perde-se só este lote.
  }
};

const enviar = async () => {
  temporizador = undefined;
  if (pendentes.length === 0) return;
  const lote = pendentes;
  pendentes = [];
  const resultado = await correrAqui(registarCommand, { eventos: lote });
  // Sem servidor ligado, o lote volta para a fila (até ao limite) e segue na próxima volta.
  if (resultado._tag !== "Success") {
    pendentes = [...lote, ...pendentes].slice(-MAXIMO_EM_ESPERA);
    agendar();
  }
};

const agendar = () => {
  if (temporizador === undefined) temporizador = setTimeout(() => void enviar(), INTERVALO_MS);
};

/** `parte` é sempre um nome fixo (`painel:terminal`, `rota:/settings/general`, `joca:voz-live`). */
export const registarUso = (parte: string) => {
  pendentes.push({ parte, t: Date.now() });
  if (pendentes.length > MAXIMO_EM_ESPERA) pendentes = pendentes.slice(-MAXIMO_EM_ESPERA);
  agendar();
};

/** Uma rota pelo seu modelo (`/_chat/$environmentId/$threadId`), nunca com os valores. */
export const parteDaRota = (routeId: string | undefined): string | null => {
  if (routeId === undefined || routeId === "" || routeId === "__root__") return null;
  const limpa = routeId.replace(/\/$/, "") || "/";
  return /^[A-Za-z0-9_$./-]{1,110}$/.test(limpa) ? `rota:${limpa}` : null;
};

/** Os painéis que apareceram agora em algum chat, por tipo (um painel aberto conta uma vez). */
export const paineisNovos = (
  antes: Readonly<Record<string, { readonly surfaces: ReadonlyArray<RightPanelSurface> }>>,
  depois: Readonly<Record<string, { readonly surfaces: ReadonlyArray<RightPanelSurface> }>>,
): ReadonlyArray<string> => {
  const novos: string[] = [];
  for (const [chave, estado] of Object.entries(depois)) {
    if (antes[chave] === estado) continue;
    const ja = new Set(antes[chave]?.surfaces.map((surface) => surface.id) ?? []);
    for (const surface of estado.surfaces) {
      if (!ja.has(surface.id)) novos.push(`painel:${surface.kind}`);
    }
  }
  return novos;
};

if (typeof window !== "undefined") window.addEventListener("pagehide", guardarPendentes);

let observandoPaineis = false;

const observarPaineis = () => {
  if (observandoPaineis) return;
  observandoPaineis = true;
  // The first state is the panels restored from the last session, not ones the owner opened now.
  let anterior = useRightPanelStore.getState().byThreadKey;
  useRightPanelStore.subscribe((estado) => {
    if (estado.byThreadKey === anterior) return;
    for (const parte of paineisNovos(anterior, estado.byThreadKey)) registarUso(parte);
    anterior = estado.byThreadKey;
  });
};

interface RouterComRotas {
  readonly state: { readonly matches: ReadonlyArray<{ readonly routeId: string }> };
  subscribe(evento: "onResolved", ouvinte: () => void): () => void;
}

export const observarRotas = (router: RouterComRotas) => {
  observarPaineis();
  if (pendentes.length > 0) agendar();
  let ultima: string | null = null;
  const registarRota = () => {
    const parte = parteDaRota(router.state.matches.at(-1)?.routeId);
    if (parte === null || parte === ultima) return;
    ultima = parte;
    registarUso(parte);
  };
  router.subscribe("onResolved", registarRota);
};
