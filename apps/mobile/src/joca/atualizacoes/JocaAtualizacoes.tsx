// Joca Studio (M-ATUAL, ATUALIZAR): secção «Atualizações» do Acerca (só Android). Procura a última release
// pública, descarrega o APK, confere o sha256 e o APK (pacote, versionCode, chave) e instala-o (`./fluxo.ts`).
// Mostra o estado da instalação e as últimas linhas do registo das atualizações.
import * as Application from "expo-application";
import type { File } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SettingsRow } from "../../features/settings/components/SettingsRow";
import { SettingsSection } from "../../features/settings/components/SettingsSection";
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
import { lerRegisto } from "./registo";

type Estado =
  | { readonly fase: "inicio" }
  | { readonly fase: "a-procurar" }
  | { readonly fase: "atual"; readonly versao: string }
  | { readonly fase: "disponivel"; readonly release: Disponivel }
  | { readonly fase: "a-descarregar"; readonly release: Disponivel; readonly pct: number | null }
  | { readonly fase: "a-verificar"; readonly release: Disponivel }
  | { readonly fase: "autorizacao"; readonly release: Disponivel; readonly apk: File }
  | { readonly fase: "instalador"; readonly release: Disponivel; readonly apk: File }
  | { readonly fase: "a-instalar"; readonly release: Disponivel; readonly apk: File }
  | { readonly fase: "confirmar"; readonly release: Disponivel; readonly apk: File }
  | { readonly fase: "erro"; readonly erro: Erro; readonly release: Disponivel | null };

const LINHAS_A_MOSTRAR = 10;

const ultimasLinhas = () => lerRegisto().then((todas) => todas.slice(-LINHAS_A_MOSTRAR));

function textoDoEstado(estado: Estado): string | null {
  switch (estado.fase) {
    case "a-procurar":
      return jocaTexto_t("Looking for updates…");
    case "atual":
      return jocaTexto_t("You're up to date.");
    case "disponivel":
      return jocaTexto_p("Version {0} available", [estado.release.versao]);
    case "a-descarregar":
      return estado.pct === null
        ? jocaTexto_t("Downloading the update…")
        : jocaTexto_p("Downloading… {0}%", [estado.pct]);
    case "a-verificar":
      return jocaTexto_t("Checking the downloaded file…");
    case "autorizacao":
      return jocaTexto_t(
        "Allow Joca Studio to install apps in the screen that opened, come back and tap Install.",
      );
    case "instalador":
      return jocaTexto_t("Android installer opened. If you cancelled it, tap Install again.");
    case "a-instalar":
      return jocaTexto_t("Installing the update… The app closes and the new version is installed.");
    case "confirmar":
      return jocaTexto_t("Android is asking you to confirm the update.");
    case "erro":
      return textoDoErro(estado.erro);
    case "inicio":
      return null;
  }
}

function textoDaAcao(estado: Estado): string {
  switch (estado.fase) {
    case "disponivel":
      return jocaTexto_t("Download and install");
    case "erro":
      return estado.release
        ? jocaTexto_t("Download and install")
        : jocaTexto_t("Check for updates");
    case "autorizacao":
    case "instalador":
    case "a-instalar":
    case "confirmar":
      return jocaTexto_t("Install");
    case "a-descarregar":
    case "a-verificar":
      return jocaTexto_t("Downloading the update…");
    case "a-procurar":
      return jocaTexto_t("Looking for updates…");
    case "inicio":
    case "atual":
      return jocaTexto_t("Check for updates");
  }
}

export function JocaAtualizacoes() {
  if (Platform.OS !== "android") return null;
  return <SeccaoAtualizacoes />;
}

function SeccaoAtualizacoes() {
  const [estado, setEstado] = useState<Estado>({ fase: "inicio" });
  const ocupado = useRef(false);
  const download = useRef<AbortController | null>(null);
  const [linhas, setLinhas] = useState<ReadonlyArray<string>>([]);
  const instalada = Application.nativeApplicationVersion;

  const recarregarRegisto = () => void ultimasLinhas().then(setLinhas);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lê o registo do disco ao abrir o ecrã
  useEffect(() => void ultimasLinhas().then(setLinhas), []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sair do ecrã cancela o download em curso
  useEffect(() => () => download.current?.abort(), []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- estado da sessão de instalação do Android
  useEffect(
    () =>
      ouvirEstadoInstalacao((e) => {
        // Depois dos outros ouvintes deste evento (o do registo escreve a linha deste estado).
        void Promise.resolve().then(ultimasLinhas).then(setLinhas);
        setEstado((atual) => {
          if (atual.fase !== "a-instalar" && atual.fase !== "confirmar") return atual;
          if (e.estado === "pede-confirmacao") return { ...atual, fase: "confirmar" };
          if (e.estado === "sucesso") return atual;
          return {
            fase: "erro",
            erro: { tipo: "android-recusou", mensagem: e.mensagem || String(e.codigo) },
            release: atual.release,
          };
        });
      }),
    [],
  );

  async function procurar() {
    setEstado({ fase: "a-procurar" });
    const r = await procurarRelease(instalada ?? "");
    if (!r.ok) setEstado({ fase: "erro", erro: r.erro, release: null });
    else if (r.valor.tipo === "atual") setEstado({ fase: "atual", versao: r.valor.versao });
    else setEstado({ fase: "disponivel", release: r.valor });
  }

  async function instalar(release: Disponivel, apk: File) {
    // Antes da chamada: o evento da sessão pode chegar antes de ela voltar.
    setEstado({ fase: "a-instalar", release, apk });
    const r = await instalarVerificado(release, apk);
    // Um APK recusado já foi apagado: voltar a tentar começa por procurar.
    if (!r.ok) {
      setEstado({
        fase: "erro",
        erro: r.erro,
        release: r.erro.tipo === "apk-recusado" ? null : release,
      });
    } else if (r.valor !== "sessao") setEstado({ fase: r.valor, release, apk });
  }

  async function descarregar(release: Disponivel) {
    const controlo = new AbortController();
    download.current = controlo;
    setEstado({ fase: "a-descarregar", release, pct: null });
    const r = await descarregarApk(
      release,
      controlo,
      (pct) => setEstado({ fase: "a-descarregar", release, pct }),
      () => setEstado({ fase: "a-verificar", release }),
    );
    download.current = null;
    if (r.ok) await instalar(release, r.valor);
    // Cancelado = saiu do ecrã: não há a quem mostrar.
    else if (r.erro.tipo !== "cancelado") setEstado({ fase: "erro", erro: r.erro, release });
  }

  async function acao() {
    // `disabled` só chega no próximo render; o ref trava dois toques no mesmo frame.
    if (ocupado.current) return;
    ocupado.current = true;
    const release = estado.fase === "disponivel" || estado.fase === "erro" ? estado.release : null;
    // As funções de cima não rejeitam: cada falha volta como `erro` e chega ao ecrã.
    if ("apk" in estado) {
      await instalar(estado.release, estado.apk);
    } else if (release) {
      await descarregar(release);
    } else {
      await procurar();
    }
    ocupado.current = false;
    recarregarRegisto();
  }

  const emCurso =
    estado.fase === "a-procurar" ||
    estado.fase === "a-descarregar" ||
    estado.fase === "a-verificar";
  const statusText = textoDoEstado(estado);
  const notas =
    "release" in estado && estado.release && estado.fase !== "erro" ? estado.release.notas : "";

  return (
    <SettingsSection title={jocaTexto_t("Updates")}>
      <View className="gap-2 p-4">
        <View className="flex-row items-center gap-4">
          <Text className="flex-1 text-lg text-foreground">{jocaTexto_t("Installed version")}</Text>
          <Text className="text-lg text-foreground-muted">
            {instalada ?? jocaTexto_t("Unknown version")}
          </Text>
        </View>
        {statusText ? (
          <Text
            accessibilityLiveRegion="polite"
            className={
              estado.fase === "erro"
                ? "text-sm text-danger-foreground"
                : "text-sm text-foreground-muted"
            }
          >
            {statusText}
          </Text>
        ) : null}
        {notas ? (
          <View className="gap-1 pt-1">
            <Text className="text-sm font-t3-medium text-foreground">
              {jocaTexto_t("What's new")}
            </Text>
            <Text selectable className="text-sm text-foreground-muted">
              {notas}
            </Text>
          </View>
        ) : null}
        {linhas.length > 0 ? (
          <View className="gap-1 pt-1">
            <Text className="text-sm font-t3-medium text-foreground">
              {jocaTexto_t("Update log")}
            </Text>
            <Text selectable className="font-mono text-xs text-foreground-muted">
              {linhas.join("\n")}
            </Text>
          </View>
        ) : null}
      </View>
      <SettingsRow
        icon={
          estado.fase === "inicio" || estado.fase === "atual" || estado.fase === "a-procurar"
            ? "arrow.clockwise"
            : "arrow.down.circle"
        }
        label={textoDaAcao(estado)}
        disabled={emCurso}
        onPress={() => void acao()}
      />
    </SettingsSection>
  );
}
