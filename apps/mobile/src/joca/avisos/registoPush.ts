// Joca Studio (ROT): os avisos do JOCA no Android. Regista o token FCM do aparelho em cada servidor com
// JOCA (`joca.pushRegister`), e volta a registar quando o token ou os servidores mudam. Com a app aberta
// o nativo não mostra nada: é a subscrição daqui que mostra os avisos novos, com a mesma ligação.
import type { AvisosDasMaquinas } from "@t3tools/client-runtime/state/joca-notificacoes";
import type { EnvironmentId, JocaPushRegisterInput, ServerConfig } from "@t3tools/contracts";
import {
  avisosPorMostrar,
  avisosUltrapassados,
  chaveDoAviso,
  corpoNoSistema,
  dadosParaTelemovel,
  idDaNotificacao,
  pedidoDoAviso,
} from "@t3tools/shared/jocaAvisos";
import { Atom } from "effect/reactivity";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AppState, Linking, Platform } from "react-native";

import { threadOnScreen } from "../../features/agent-awareness/notificationNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../state/server";
import { ambientesDoJoca, type Entrega, jaEstaAVer } from "./logica";
import {
  CANAL_DOS_ALARMES,
  configurarJocaNativo,
  esquemaDaApp,
  fecharNoNativo,
  mostrarNoNativo,
} from "./nativo";
import { seguirPermissao } from "./permissao";
import { avisosDeTodasAtom, correr, registarPushCommand, type Resultado } from "./rpc";

type Configs = ReadonlyMap<EnvironmentId, Pick<ServerConfig, "jocaWorkspaceRoot">>;

/** What this phone and each server said about notices with the app closed. */
export const entregaFechadaAtom = Atom.make<ReadonlyMap<EnvironmentId | "aparelho", Entrega>>(
  new Map<EnvironmentId | "aparelho", Entrega>(),
).pipe(Atom.keepAlive);

function marcarEntrega(quem: EnvironmentId | "aparelho", entrega: Entrega | null): void {
  const atual = appAtomRegistry.get(entregaFechadaAtom);
  if ((atual.get(quem) ?? null) === entrega) return;
  const novo = new Map(atual);
  if (entrega === null) novo.delete(quem);
  else novo.set(quem, entrega);
  appAtomRegistry.set(entregaFechadaAtom, novo);
}

export interface DependenciasDoRegisto {
  readonly lerToken: () => Promise<string | null>;
  readonly aoMudarToken: (ouvir: (token: string) => void) => () => void;
  readonly lerConfigs: () => Configs;
  readonly aoMudarConfigs: (ouvir: () => void) => () => void;
  readonly registar: (
    environmentId: EnvironmentId,
    input: JocaPushRegisterInput,
  ) => Promise<Resultado<{ readonly firebase: boolean }>>;
  readonly etiqueta: string;
  /** What is known about the closed app, from this phone or that server; `null` forgets it. */
  readonly entrega: (quem: EnvironmentId | "aparelho", entrega: Entrega | null) => void;
}

/** Um registo por par servidor-token; uma falha fica no registo e tenta-se na mudança seguinte. */
export function iniciarRegistoPush(deps: DependenciasDoRegisto): () => void {
  let token: string | null = null;
  const feitos = new Set<string>();
  const perguntados = new Set<EnvironmentId>();
  const sincronizar = () => {
    if (token === null) return;
    const atual = token;
    const ambientes = ambientesDoJoca(deps.lerConfigs());
    // A server that left the list says nothing about delivery, and registers again if it returns.
    for (const environmentId of perguntados) {
      if (ambientes.includes(environmentId)) continue;
      perguntados.delete(environmentId);
      for (const chave of feitos) {
        if (chave.startsWith(`${environmentId}\n`)) feitos.delete(chave);
      }
      deps.entrega(environmentId, null);
    }
    for (const environmentId of ambientes) {
      const chave = `${environmentId}\n${atual}`;
      if (feitos.has(chave)) continue;
      feitos.add(chave);
      perguntados.add(environmentId);
      deps.entrega(environmentId, "espera");
      void deps
        .registar(environmentId, { token: atual, platform: "android", label: deps.etiqueta })
        .then((resultado) => {
          if (resultado._tag === "Failure") {
            feitos.delete(chave);
            console.warn("[joca-avisos] pushRegister failed", resultado.error);
          } else if (feitos.has(chave)) {
            // Not one that left while it was answering.
            deps.entrega(environmentId, resultado.value.firebase ? "chega" : "falta");
          }
        });
    }
  };
  const pararToken = deps.aoMudarToken((novo) => {
    token = novo;
    deps.entrega("aparelho", "chega");
    sincronizar();
  });
  const pararConfigs = deps.aoMudarConfigs(sincronizar);
  void deps.lerToken().then((lido) => {
    deps.entrega("aparelho", lido === null && token === null ? "falta" : "chega");
    if (lido === null || token !== null) return;
    token = lido;
    sincronizar();
  });
  return () => {
    pararToken();
    pararConfigs();
  };
}

async function lerTokenNativo(): Promise<string | null> {
  try {
    const lido = await Notifications.getDevicePushTokenAsync();
    return typeof lido.data === "string" && lido.data.trim() !== "" ? lido.data.trim() : null;
  } catch (error) {
    // Sem `google-services.json` não há FCM: os avisos só aparecem com a app aberta.
    console.warn("[joca-avisos] no FCM token, push stays off", error);
    return null;
  }
}

function ligacaoDoAviso(id: string, ambiente: EnvironmentId): string {
  return `${esquemaDaApp()}://joca/avisos?id=${encodeURIComponent(id)}&env=${encodeURIComponent(ambiente)}`;
}

// By `idDaNotificacao`, as the notifications are: two machines can hold the same id.
const fechados = new Set<string>();

/** Respondido noutro aparelho: sai do ecrã deste. */
function fecharRespondidos({ todos }: AvisosDasMaquinas): void {
  const nomes: Array<string> = [];
  for (const notice of todos) {
    const nome = idDaNotificacao(notice.maquina, notice.id);
    if (notice.status === "open") fechados.delete(nome);
    else if (!fechados.has(nome)) nomes.push(nome);
  }
  const ultrapassados = avisosUltrapassados(mostrados, { notices: todos });
  if (nomes.length === 0 && ultrapassados.length === 0) return;
  for (const nome of nomes) fechados.add(nome);
  for (const nome of ultrapassados) mostrados.delete(nome);
  const sair = [...nomes, ...ultrapassados];
  fecharNoNativo(sair);
  for (const nome of sair) {
    void Notifications.dismissNotificationAsync(nome).catch(() => undefined);
  }
}

/** What this app put on screen: name to the request it showed. */
const mostrados = new Map<string, string>();

/** Com a app ativa, os avisos novos viram notificações locais (o nativo cala-se em primeiro plano). */
function mostrarEmPrimeiroPlano(): () => void {
  const desde = new Date().toISOString();
  const vistos = new Set<string>();
  let parar: (() => void) | null = null;

  const ligar = () => {
    const ativa = AppState.currentState === "active";
    if (ativa === (parar !== null)) return;
    parar?.();
    parar = null;
    if (!ativa) return;
    parar = appAtomRegistry.subscribe(
      avisosDeTodasAtom,
      (todos) => {
        if (todos === null) return;
        fecharRespondidos(todos);
        for (const notice of avisosPorMostrar(vistos, todos, desde, { aparelho: "phone" })) {
          vistos.add(chaveDoAviso(notice));
          if (jaEstaAVer(notice, threadOnScreen())) continue;
          mostrados.set(idDaNotificacao(notice.maquina, notice.id), pedidoDoAviso(notice));
          if (mostrarNoNativo(dadosParaTelemovel(notice, notice.maquina))) continue;
          void Notifications.scheduleNotificationAsync({
            identifier: idDaNotificacao(notice.maquina, notice.id),
            content: {
              title: notice.title,
              body: corpoNoSistema(notice),
              data: { joca_kind: "aviso", url: ligacaoDoAviso(notice.id, notice.maquina) },
            },
            trigger: notice.kind === "alarm" ? { channelId: CANAL_DOS_ALARMES } : null,
          }).catch((error: unknown) =>
            console.warn("[joca-avisos] local notification failed", error),
          );
        }
      },
      { immediate: true },
    );
  };

  const estado = AppState.addEventListener("change", ligar);
  // O T3 só encaminha toques com ligação de fio; o das notificações locais dos avisos trata-se aqui.
  const toques = Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as Record<string, unknown> | null;
    if (data?.joca_kind === "aviso" && typeof data.url === "string") {
      void Linking.openURL(data.url).catch((error: unknown) =>
        console.warn("[joca-avisos] open notice failed", error),
      );
    }
  });
  ligar();
  return () => {
    estado.remove();
    toques.remove();
    parar?.();
  };
}

export function startJocaAvisos(): void {
  if (Platform.OS !== "android") return;
  configurarJocaNativo();
  seguirPermissao();
  iniciarRegistoPush({
    lerToken: lerTokenNativo,
    aoMudarToken: (ouvir) => {
      const subscription = Notifications.addPushTokenListener((token) => {
        if (typeof token.data === "string" && token.data.trim() !== "") ouvir(token.data.trim());
      });
      return () => subscription.remove();
    },
    lerConfigs: () => appAtomRegistry.get(environmentServerConfigsAtom),
    aoMudarConfigs: (ouvir) => appAtomRegistry.subscribe(environmentServerConfigsAtom, ouvir),
    registar: (environmentId, input) => correr(registarPushCommand, environmentId, input),
    etiqueta: Constants.deviceName?.trim().slice(0, 80) || "Android device",
    entrega: marcarEntrega,
  });
  mostrarEmPrimeiroPlano();
}
