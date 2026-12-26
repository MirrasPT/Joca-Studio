// JOCA: VOZ-LIVE — uma conversa por voz com um chat, sem ecrã: liga o motor partilhado ao
// microfone, à voz, ao envio e à sessão de áudio deste telemóvel.
import {
  criarConversaPorVoz,
  type ChatDaConversaPorVoz,
} from "@t3tools/client-runtime/joca/conversa-voz/conversa";
import { criarOuvido } from "@t3tools/client-runtime/joca/conversa-voz/ouvido";
import {
  CommandId,
  JOCA_VOZ_PREFIXO,
  MessageId,
  type ProviderInteractionMode,
  type ReadAloudSettings,
  type RuntimeMode,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { requestRecordingPermissionsAsync } from "expo-audio";

import {
  acquireAudioSession,
  activateAudioSession,
  isAudioSessionOwner,
  releaseAudioSession,
} from "../../lib/audioSession";
import type { MicrophoneEntry } from "../../lib/microphonePriority";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { uuidv4 } from "../../lib/uuid";
import { chooseJocaAudio, queueJocaPcm } from "../audio/fila";
import { decidePermissionByVoice } from "../permissoes/rpc";
import { definicoesDaVoz } from "./definicoesDaVoz";
import { criarMicrofone } from "./microfone";
import type { ModuloConversaAudio } from "./moduloConversaAudio";
import { devolverPedido, entregar, fila, porNaCaixa } from "./pedidos";
import type { AvisoDaConversa, frasesDaVoz } from "./textos";
import { criarPortasDeTranscricao } from "./transcricao";
import { aquecerVoz, criarVozDaConversa } from "./voz";

/** O que a conversa lê do ecrã, sempre o mais recente. */
export interface ContextoDaConversa {
  readonly chat: ChatDaConversaPorVoz;
  /** O que a voz diz, já na língua da app. */
  readonly frases: ReturnType<typeof frasesDaVoz>;
  readonly locale: string;
  readonly vozEscolhida: ReadAloudSettings;
  readonly microfones: ReadonlyArray<MicrophoneEntry>;
  readonly runtimeMode: RuntimeMode | null;
  readonly interactionMode: ProviderInteractionMode;
  readonly acabado: boolean;
  readonly pararTrabalho: () => Promise<void>;
}

export function criarSessaoDaConversa(input: {
  readonly chat: ScopedThreadRef;
  readonly modulo: ModuloConversaAudio;
  readonly ler: () => ContextoDaConversa;
  readonly avisar: (aviso: AvisoDaConversa) => void;
}) {
  const { chat, ler, avisar } = input;
  const { environmentId, threadId } = chat;
  const threadKey = scopedThreadKey(environmentId, threadId);
  const transcricao = criarPortasDeTranscricao(environmentId);
  const ouvido = criarOuvido(transcricao);
  const voz = criarVozDaConversa();
  let sessaoDeAudio: ReturnType<typeof acquireAudioSession> | null = null;
  let fechada = false;
  /** O som a ser devolvido: a sessão seguinte só se pede depois. */
  let aLargar: Promise<void> = Promise.resolve();
  let vezDoSom = 0;
  /** O pedido de permissão do sistema tira a app do ecrã: isso não é interromper. */
  let aPedirPermissao = false;

  const devolver = (texto: string) => {
    porNaCaixa(chat, texto).catch((erro: unknown) => {
      console.warn("[joca:voz] could not put the words in the message box", erro);
      avisar({ tipo: "guardar" });
    });
  };

  const microfone = criarMicrofone({
    modulo: input.modulo,
    permissao: async () => {
      aPedirPermissao = true;
      try {
        const { granted } = await requestRecordingPermissionsAsync();
        if (!granted) avisar({ tipo: "permissao-do-microfone" });
        return granted;
      } finally {
        aPedirPermissao = false;
      }
    },
    ordem: () => ler().microfones,
    receber: (pcm) => conversa.receber(pcm),
    parou: () => {
      void conversa.interromperPor("interrompida");
    },
  });

  // A sessão de áudio dura enquanto a conversa ouve: calar o microfone não pode calar a resposta.
  const garantirSessao = async () => {
    const vez = vezDoSom;
    await aLargar;
    if (fechada || vez !== vezDoSom) throw new Error("The conversation stopped meanwhile.");
    // Só depois de esperar: de duas chamadas ao mesmo tempo, a segunda já a encontra pedida.
    if (sessaoDeAudio !== null && isAudioSessionOwner(sessaoDeAudio)) return;
    const nova = acquireAudioSession("recording", () => {
      // Uma sessão que já se está a largar não interrompe a conversa.
      if (sessaoDeAudio === nova) void conversa.interromperPor("interrompida");
    });
    sessaoDeAudio = nova;
    if (!(await activateAudioSession(nova, { mixWithOthers: true })) || fechada)
      throw new Error("Another recording is using the microphone.");
  };

  /** Em pausa e no fim, o som volta à app e às outras apps. */
  const largarSom = () => {
    vezDoSom += 1;
    const sessao = sessaoDeAudio;
    if (sessao === null) return aLargar;
    sessaoDeAudio = null;
    aLargar = devolverSom(sessao);
    return aLargar;
  };
  const devolverSom = async (sessao: ReturnType<typeof acquireAudioSession>) => {
    // Antes de libertar, com a sessão ainda ativa, é que o iOS avisa as outras apps. Se outro já
    // ficou com o som, não se lhe mexe.
    if (isAudioSessionOwner(sessao))
      await input.modulo.largar().catch((erro: unknown) => {
        console.warn("[joca:voz] could not give the sound back", erro);
      });
    await releaseAudioSession(sessao).catch((erro: unknown) => {
      console.warn("[joca:voz] could not release the audio session", erro);
    });
  };

  const definicoes = (para: "aviso" | "resposta") => {
    const { locale, vozEscolhida } = ler();
    return definicoesDaVoz({
      para,
      environmentId,
      locale,
      settings: vozEscolhida,
      aDescarregar: (bytes) =>
        avisar({ tipo: "a-descarregar-voz", megabytes: Math.ceil(bytes / 1_000_000) }),
      aoFalhar: () => avisar({ tipo: "voz-nao-chegou" }),
    });
  };

  const enviar = async (texto: string, modo: "juntar" | "corrigir") => {
    const { runtimeMode, interactionMode, acabado } = ler();
    // Arquivado, apagado ou por carregar: as palavras ficam na caixa, não seguem às cegas.
    if (acabado) return devolver(texto);
    if (runtimeMode === null) {
      devolver(texto);
      throw new Error("The chat is not loaded yet.");
    }
    await fila.enviarPedido(
      {
        threadKey,
        environmentId,
        threadId,
        runtimeMode,
        interactionMode,
        texto,
        modo,
        commandId: CommandId.make(uuidv4()),
        messageId: MessageId.make(uuidv4()),
        feitoEm: Date.now(),
      },
      { entregar, devolver: devolverPedido },
    );
  };

  const conversa = criarConversaPorVoz({
    chave: threadKey,
    agora: () => performance.now(),
    chat: () => ler().chat,
    ouvido,
    microfone: {
      ligar: async () => {
        await garantirSessao();
        return microfone.ligar();
      },
      desligar: microfone.desligar,
    },
    voz,
    definicoes,
    largarSom: () => void largarSom(),
    frase: (frase) => ler().frases.frase(frase),
    noChat: () => ler().frases.noChat(),
    queriaDizer: (texto) => ler().frases.queriaDizer(texto),
    enviar: (texto, modo) => enviar(`${JOCA_VOZ_PREFIXO}${texto}`, modo),
    recolherPedidos: () => fila.recolherPedidos(threadKey, devolverPedido),
    largarPedidos: () => fila.largarPedidos(threadKey),
    responderPermissao: async (requestId, decision) =>
      (await decidePermissionByVoice(environmentId, { requestId, decision, threadId }))._tag ===
      "Success",
    pararTrabalho: () => {
      ler()
        .pararTrabalho()
        .catch((erro: unknown) => {
          console.warn("[joca:voz] could not stop the agent", erro);
          avisar({ tipo: "parar" });
        });
    },
    devolver,
    guardarAudio: (s16le) => {
      const jobId = uuidv4();
      const alvo = { kind: "thread", environmentId, threadId } as const;
      const guardado = queueJocaPcm(alvo, s16le, Date.now(), jobId).then(
        (porGuardar) => {
          if (porGuardar) avisar({ tipo: "guardar" });
          return true;
        },
        (erro: unknown) => {
          console.warn("[joca:voz] could not keep the sound", erro);
          avisar({ tipo: "guardar" });
          return false;
        },
      );
      return async () =>
        // Sem nada guardado, as palavras são de quem as tem; senão, só se a fila as der de volta.
        !(await guardado) || (await chooseJocaAudio(jobId, "cancel").catch(() => false));
    },
    avisar: (falha, erro) => {
      console.warn(`[joca:voz] ${falha}`, erro);
      avisar({ tipo: falha });
    },
  });

  return {
    conversa,
    voz,
    /** Sem o detetor, as frases fecham depois de uma pausa de 1,6 s. */
    prepararDetetor: () => {
      ouvido.marcarDetetor(false);
      new Promise<void>((resolve) => resolve(transcricao.prepararDetetor()))
        .then(() => ouvido.marcarDetetor(true))
        .catch((erro: unknown) => {
          console.warn("[joca:voz] the end-of-sentence detector is not available", erro);
          if (!fechada) avisar({ tipo: "sem-detetor" });
        });
    },
    aPedirPermissao: () => aPedirPermissao,
    /** Pede já a voz, como na web: a primeira resposta encontra-a descarregada e carregada. */
    aquecerVoz: () => {
      definicoes("resposta")
        .then(aquecerVoz)
        .catch((erro: unknown) => {
          console.warn("[joca:voz] the voice is not ready yet", erro);
        });
    },
    /** Fecha o microfone, devolve à caixa o que não seguiu e larga o som. */
    fechar: async () => {
      if (fechada) return;
      fechada = true;
      const recolhido = conversa.fechar();
      voz.stop();
      await largarSom();
      await recolhido;
    },
  };
}

export type SessaoDaConversa = ReturnType<typeof criarSessaoDaConversa>;
