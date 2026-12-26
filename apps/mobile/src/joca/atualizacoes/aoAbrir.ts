// Joca Studio (ATUALIZAR): ao abrir a app (só Android), procura uma versão nova no máximo de 6 em 6 h. Se
// houver, fica só um sinal no sino; um toque nele pergunta «Atualizar agora». O fluxo é o mesmo do Acerca
// (`./fluxo.ts`) e cada passo fica no registo.
import * as Application from "expo-application";
import type { File } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { Alert, AppState, Platform, ToastAndroid } from "react-native";

import { jocaTexto_p, jocaTexto_t } from "../i18n/texto";
import {
  descarregarApk,
  type Disponivel,
  type Erro,
  instalarVerificado,
  ouvirEstadoInstalacao,
  procurarRelease,
  textoDoErro,
} from "./fluxo";

export const INTERVALO_MS = 6 * 3_600_000;

export function deveVerificar(ultima: number | null, agora: number): boolean {
  return ultima === null || agora - ultima >= INTERVALO_MS;
}

// Em memória: abrir a app de novo volta a verificar (uma chamada à API pública do GitHub).
let ultima: number | null = null;
let iniciado = false;

export function startJocaAtualizacoes(): void {
  if (Platform.OS !== "android" || iniciado) return;
  iniciado = true;
  AppState.addEventListener("change", (estado) => {
    if (estado === "active") verificar();
  });
  if (AppState.currentState === "active") verificar();
}

let disponivel: Disponivel | null = null;
const ouvintes = new Set<() => void>();
function ouvir(ouvinte: () => void) {
  ouvintes.add(ouvinte);
  return () => void ouvintes.delete(ouvinte);
}

/** The new version the last check found, for the bell; `null` when this one is current. */
export const useVersaoNova = (): Disponivel | null => useSyncExternalStore(ouvir, () => disponivel);

function verificar() {
  const agora = Date.now();
  if (!deveVerificar(ultima, agora)) return;
  ultima = agora;
  // As falhas da procura ficam no registo (Acerca); ao abrir não se interrompe o dono por elas.
  void procurarRelease(Application.nativeApplicationVersion ?? "").then((r) => {
    if (!r.ok) return;
    disponivel = r.valor.tipo === "disponivel" ? r.valor : null;
    for (const ouvinte of ouvintes) ouvinte();
  });
}

export function perguntarSeAtualiza(release: Disponivel) {
  Alert.alert(jocaTexto_p("Version {0} available", [release.versao]), release.notas || undefined, [
    { text: jocaTexto_t("Later"), style: "cancel" },
    { text: jocaTexto_t("Update now"), onPress: () => void atualizar(release) },
  ]);
}

const avisarErro = (erro: Erro) => Alert.alert(textoDoErro(erro));

async function atualizar(release: Disponivel) {
  ToastAndroid.show(jocaTexto_t("Downloading the update…"), ToastAndroid.SHORT);
  const descarregado = await descarregarApk(
    release,
    new AbortController(),
    () => {},
    () => {},
  );
  if (!descarregado.ok) avisarErro(descarregado.erro);
  else await instalar(release, descarregado.valor);
}

async function instalar(release: Disponivel, apk: File) {
  const parar = ouvirEstadoInstalacao((e) => {
    // Com «pede-confirmacao» o próprio Android já mostra o pedido por cima da app.
    if (e.estado === "pede-confirmacao") return;
    parar();
    if (e.estado === "falha") {
      avisarErro({ tipo: "android-recusou", mensagem: e.mensagem || String(e.codigo) });
    }
  });
  const r = await instalarVerificado(release, apk);
  if (r.ok && r.valor === "sessao") {
    Alert.alert(
      jocaTexto_t("Installing the update… The app closes and the new version is installed."),
    );
    return;
  }
  parar();
  if (!r.ok) avisarErro(r.erro);
  else if (r.valor === "autorizacao") {
    // O diálogo fica por baixo das definições: ao voltar, «Instalar» tenta de novo com o mesmo APK.
    Alert.alert(
      jocaTexto_t(
        "Allow Joca Studio to install apps in the screen that opened, come back and tap Install.",
      ),
      undefined,
      [
        { text: jocaTexto_t("Later"), style: "cancel" },
        { text: jocaTexto_t("Install"), onPress: () => void instalar(release, apk) },
      ],
    );
  }
}
