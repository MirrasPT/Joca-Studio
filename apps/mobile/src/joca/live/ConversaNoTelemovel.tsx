// JOCA: VOZ-LIVE — o cartão da conversa no telemóvel: o estado, o que se disse e ouve, o pedido de
// permissão e os comandos. A conversa em si está em `sessao`.
import { useAtomValue } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useLocale } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Platform, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { readAloudController } from "../../features/read-aloud/playback";
import { useReadAloudSettings } from "../../features/read-aloud/useReadAloudSettings";
import { voiceGrantAtom, voiceSpeechStatusAtom } from "../../features/voice-input/voiceDestination";
import { microphoneOrder } from "../../lib/microphonePriority";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { mobilePreferencesAtom } from "../../state/preferences";
import { JocaEye, type JocaEyeHandle } from "../olho/JocaEye";
import type { EstadoOlho } from "../olho/motorOlho";
import { JocaPermissionCard } from "../permissoes/CartaoDePermissao";
import { fecharConversaPorVoz } from "./estado";
import type { ModuloConversaAudio } from "./moduloConversaAudio";
import { criarSessaoDaConversa, type ContextoDaConversa } from "./sessao";
import { type AvisoDaConversa, avisoEmPalavras, estadoEmPalavras, frasesDaVoz } from "./textos";
import { destinoDaConversa } from "./transcricao";
import { useChatDaConversa } from "./useChatDaConversa";

const A_PENSAR = new Set(["a-enviar", "a-trabalhar", "a-pensar", "a-preparar"]);

/** O contexto mais recente, para a conversa, que corre fora do React, o ler quando precisa. */
function criarCaixa(primeiro: ContextoDaConversa) {
  let atual = primeiro;
  return {
    ler: () => atual,
    escrever: (novo: ContextoDaConversa) => {
      atual = novo;
    },
  };
}

function estaNoEcra(chat: ScopedThreadRef) {
  if (!rootNavigationRef.isReady()) return false;
  const rota = rootNavigationRef.getCurrentRoute();
  const params = rota?.params as { environmentId?: unknown; threadId?: unknown } | undefined;
  return (
    rota?.name === "Thread" &&
    params?.environmentId === chat.environmentId &&
    params.threadId === chat.threadId
  );
}

export function ConversaNoTelemovel(props: {
  readonly chat: ScopedThreadRef;
  readonly modulo: ModuloConversaAudio;
}) {
  const { environmentId, threadId } = props.chat;
  const gt = useGT();
  const locale = useLocale();
  const vozEscolhida = useReadAloudSettings();
  const preferencias = useAtomValue(mobilePreferencesAtom);
  const microfones = microphoneOrder(
    AsyncResult.isSuccess(preferencias) ? preferencias.value.microphones : undefined,
    Platform.OS === "ios" ? "ios" : "android",
  );
  const dados = useChatDaConversa(props.chat);

  // Só se grava com o computador que escreve ligado e com o modelo dele instalado.
  const escolha = useAtomValue(voiceGrantAtom);
  const destino = destinoDaConversa(escolha?.destination ?? null, environmentId);
  const ligacao = useAtomValue(destino.atom);
  const modelo = useAtomValue(voiceSpeechStatusAtom(destino.environmentId));
  const semModelo =
    destino.nuvem === undefined &&
    AsyncResult.isSuccess(modelo) &&
    modelo.value?.supported === true &&
    modelo.value.state === "missing-model";
  const podeOuvir = ligacao !== null && !semModelo;

  const contexto: ContextoDaConversa = {
    chat: dados.chat,
    frases: frasesDaVoz(gt, locale),
    locale,
    vozEscolhida,
    microfones,
    runtimeMode: dados.runtimeMode,
    interactionMode: dados.interactionMode,
    acabado: dados.acabado,
    pararTrabalho: dados.pararTrabalho,
  };
  const [caixa] = useState(() => criarCaixa(contexto));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest chat to the conversation, which runs outside React
  useLayoutEffect(() => {
    caixa.escrever(contexto);
  });

  const [aviso, setAviso] = useState<AvisoDaConversa | null>(null);
  const [sessao] = useState(() =>
    criarSessaoDaConversa({
      chat: props.chat,
      modulo: props.modulo,
      ler: caixa.ler,
      avisar: setAviso,
    }),
  );
  const { conversa } = sessao;
  const retrato = useSyncExternalStore(conversa.subscrever, conversa.retrato);

  const [iniciada, setIniciada] = useState(false);
  const comecar = () => {
    setIniciada(true);
    readAloudController.stop();
    conversa.iniciar();
  };
  const [aoAbrir] = useState(() => ({ comecar, podeOuvir }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the microphone with the card and closes it with the card
  useEffect(() => {
    if (aoAbrir.podeOuvir) aoAbrir.comecar();
    return () => {
      void sessao.fechar();
    };
  }, [sessao, aoAbrir]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a lost computer ends the listening at once
  useEffect(() => {
    if (!podeOuvir && iniciada) void conversa.interromperPor("sem-computador");
  }, [podeOuvir, iniciada, conversa]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the app leaving the screen, or the screen locking, ends the listening
  useEffect(() => {
    const subscricao = AppState.addEventListener("change", (estado) => {
      if (estado === "background" && !sessao.aPedirPermissao())
        void conversa.interromperPor("fora-do-ecra");
    });
    return () => subscricao.remove();
  }, [sessao, conversa]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a chat archived or deleted meanwhile has no conversation
  useEffect(() => {
    if (dados.acabado) fecharConversaPorVoz();
  }, [dados.acabado]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the conversation, outside React, that the chat may have something new
  useEffect(() => {
    conversa.mudou();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads the end-of-sentence detector and the voice on the computer
  useEffect(() => {
    if (ligacao === null) return;
    sessao.prepararDetetor();
    sessao.aquecerVoz();
  }, [ligacao, sessao]);

  const olho = useRef<JocaEyeHandle>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the eye with the voice while the microphone is open
  useEffect(() => {
    if (!retrato.aOuvir) return;
    const relogio = setInterval(() => olho.current?.setLevel(conversa.nivel()), 100);
    return () => clearInterval(relogio);
  }, [retrato.aOuvir, conversa]);

  const situacao = !podeOuvir && !iniciada ? "sem-computador" : retrato.situacao;
  const [titulo, dica] =
    semModelo && situacao === "sem-computador"
      ? [gt`Paused`, gt`Install a transcription model on the computer to talk by voice.`]
      : estadoEmPalavras(gt, situacao, retrato);
  const parada = retrato.interrompida !== null || !iniciada;
  const estadoDoOlho: EstadoOlho = retrato.aResponder
    ? "speaking"
    : retrato.silenciado || parada
      ? "sleeping"
      : situacao === "a-ouvir-te"
        ? "listening"
        : A_PENSAR.has(situacao)
          ? "thinking"
          : "idle";

  const noEcra = useSyncExternalStore(
    (mudou) => rootNavigationRef.addListener("state", mudou),
    () => estaNoEcra(props.chat),
  );

  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  return (
    // Em cima, para não tapar a caixa de mensagem, para onde volta o que não seguiu.
    <View
      pointerEvents="box-none"
      className="absolute inset-x-0 top-0 px-3"
      style={{ paddingTop: insets.top + 52 }}
    >
      <View
        className="rounded-3xl border border-border bg-card shadow-lg"
        accessibilityLabel={gt`Voice conversation`}
      >
        <ScrollView
          style={{ maxHeight: height * 0.55 }}
          contentContainerClassName="gap-2 p-3"
          keyboardShouldPersistTaps="handled"
        >
          <View className="flex-row items-center gap-2">
            <Text numberOfLines={2} className="min-w-0 flex-1 text-xs text-foreground-muted">
              {dados.titulo === null
                ? gt`Voice conversation`
                : gt`Voice conversation in “${{ chat: dados.titulo }}”`}
            </Text>
            {noEcra ? null : (
              <Button
                label={gt`Open chat`}
                tone="text"
                onPress={() => {
                  if (rootNavigationRef.isReady())
                    rootNavigationRef.dispatch(
                      StackActions.push("Thread", { environmentId, threadId }),
                    );
                }}
              />
            )}
          </View>
          <Pressable
            disabled={!retrato.aResponder}
            onPress={() => conversa.interromper()}
            accessibilityRole={retrato.aResponder ? "button" : undefined}
            accessibilityHint={retrato.aResponder ? gt`Stops the voice and listens` : undefined}
            className="min-h-11 flex-row items-center gap-3"
          >
            <JocaEye ref={olho} state={estadoDoOlho} width={40} />
            <View className="min-w-0 flex-1">
              <Text
                className="text-base font-t3-medium text-foreground"
                accessibilityLiveRegion="polite"
              >
                {titulo}
              </Text>
              {dica === null ? null : <Text className="text-sm text-foreground-muted">{dica}</Text>}
            </View>
          </Pressable>
          {aviso === null ? null : (
            <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
              {avisoEmPalavras(gt, aviso)}
            </Text>
          )}
          <Legendas
            // Uma pausa fecha a caixa de correção: o que lá estava já voltou à caixa de mensagem.
            key={retrato.interrompida ?? "ativa"}
            disse={retrato.disse}
            ouve={retrato.ouve}
            podeCorrigir={retrato.podeCorrigir}
            comecarCorrecao={conversa.comecarCorrecao}
            rascunhar={conversa.rascunhar}
            largarCorrecao={conversa.largarCorrecao}
            corrigir={conversa.corrigir}
          />
          <JocaPermissionCard environmentId={environmentId} threadId={threadId} />
          <View className="flex-row flex-wrap items-center justify-end gap-2">
            {parada ? (
              <Button
                label={gt`Continue`}
                tone="primary"
                disabled={!podeOuvir}
                onPress={() => {
                  setAviso(null);
                  if (iniciada) conversa.retomar();
                  else comecar();
                }}
              />
            ) : (
              <>
                {situacao === "desistiu" ? (
                  <Button label={gt`Try again`} onPress={conversa.tentarDeNovo} />
                ) : null}
                <IconButton
                  icon={retrato.silenciado ? "mic.slash" : "mic"}
                  accessibilityLabel={
                    retrato.silenciado ? gt`Turn microphone on` : gt`Mute microphone`
                  }
                  selected={retrato.silenciado}
                  variant="tonal"
                  onPress={conversa.alternarMicrofone}
                />
              </>
            )}
            {retrato.podeParar ? (
              <Button label={gt`Stop`} tone="danger" onPress={conversa.pararTudo} />
            ) : null}
            <IconButton
              icon="xmark"
              accessibilityLabel={gt`End voice mode`}
              variant="tonal"
              onPress={fecharConversaPorVoz}
            />
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

/** O que a pessoa disse, que se pode reescrever, e o que está a ser lido. */
function Legendas(props: {
  readonly disse: string;
  readonly ouve: string;
  readonly podeCorrigir: boolean;
  readonly comecarCorrecao: () => void;
  readonly rascunhar: (texto: string) => void;
  readonly largarCorrecao: () => void;
  readonly corrigir: (texto: string) => void;
}) {
  const gt = useGT();
  const [rascunho, setRascunho] = useState<string | null>(null);
  if (rascunho !== null)
    return (
      <View className="gap-2">
        <AppTextInput
          autoFocus
          multiline
          value={rascunho}
          onChangeText={(texto) => {
            setRascunho(texto);
            props.rascunhar(texto);
          }}
          accessibilityLabel={gt`What you said`}
          className="min-h-11 rounded-xl border border-border px-3 py-2 text-base text-foreground"
        />
        <View className="flex-row justify-end gap-2">
          <Button
            label={gt`Cancel`}
            tone="text"
            onPress={() => {
              setRascunho(null);
              props.largarCorrecao();
            }}
          />
          <Button
            label={gt`Send`}
            tone="primary"
            disabled={rascunho.trim() === ""}
            onPress={() => {
              setRascunho(null);
              props.corrigir(rascunho);
            }}
          />
        </View>
      </View>
    );
  return (
    <View className="gap-1">
      {props.disse === "" ? null : (
        <View className="flex-row items-center gap-1">
          <Text numberOfLines={4} className="min-w-0 flex-1 text-sm text-foreground">
            <Text className="text-sm text-foreground-muted">{gt`You`}: </Text>
            {props.disse}
          </Text>
          {props.podeCorrigir ? (
            <IconButton
              icon="pencil"
              accessibilityLabel={gt`Rewrite what you said`}
              onPress={() => {
                setRascunho(props.disse);
                props.comecarCorrecao();
              }}
            />
          ) : null}
        </View>
      )}
      {props.ouve === "" ? null : (
        <Text numberOfLines={3} className="text-sm text-foreground-muted">
          {props.ouve}
        </Text>
      )}
    </View>
  );
}
