// JOCA: VOZ-LIVE — the hands-free voice conversation with a chat. One recording stays open; each
// sentence is cut from it, written out and handed to the conversation rules (join, correct, stop,
// notices). The reply is read aloud as it arrives; talking over it pauses it, and words stop it.
import type { VoiceInputErrorCode } from "@t3tools/client-runtime/voice-input";
import { JOCA_VOZ_PREFIXO, type EnvironmentId, type ProjectId } from "@t3tools/contracts";
import {
  atividadeDoAgente,
  type ChatDaConversa,
  type Conversa,
  conversaNova,
  estadoDaCorrida,
  type EventoDaConversa,
  type Frase,
  type ItemDoTurno,
  passoDaConversa,
  type PedidoPorVoz,
  podeFecharJa,
  soDizParar,
} from "@t3tools/shared/jocaConversa";
import {
  oQueInterrompeu,
  proximoTrecho,
  respostaFalada,
  temPalavras,
} from "@t3tools/shared/jocaFala";
import { useGT, useLocale } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { useStableCallback } from "~/hooks/useStableCallback";
import { toastManager } from "../../components/ui/toast";
import { useClientSettings } from "../../hooks/useSettings";
import { readAloudController, warmReadAloud } from "../../speech/readAloud";
import { useEnvironmentSpeechInput } from "../../speech/useEnvironmentSpeechInput";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { pararComputadorPorVoz, segurarComputadorPorVoz } from "../controlo/voz";
import { BarraDaConversa, CaixaDaConversa, type EstadoDaCaixa } from "./CaixaDaConversa";
import { useJanelaDaConversa } from "./janelaDaConversa";
import {
  criarDeteccaoDeFala,
  criarVigiaDaPausa,
  DETECCAO_A_INTERROMPER,
  DETECCAO_A_INTERROMPER_COM_ECO,
  DETECCAO_COM_TURNO,
  DETECCAO_PADRAO,
  FALA_SEGUIDA_MS,
  FECHO_DE_FRASE_ACABADA_MS,
} from "@t3tools/shared/jocaDeteccaoDeFala";
import {
  conversaPorVozAtiva,
  fecharConversaPorVoz,
  type Lido,
  lerLido,
  marcarLido,
  useLugarDaCaixa,
} from "./estado";
import { noChat, textoDaFrase } from "./frases";
import type { EstadoDoOlho } from "./OlhoDaConversa";
import { largarPedidos } from "./filaDePedidos";
import { servidorDeVozes } from "./servidorDeVozes";
import { useOuvidoDaConversa } from "./useOuvidoDaConversa";
import { vozDoComputador } from "@t3tools/client-runtime/joca/conversa-voz/voz-do-computador";
import { textoDoEcra } from "~/joca/i18n/texto";

type Fase = "a-ouvir" | "a-falares" | "a-responder";

const TICK_MS = 100;
/** Sound kept from before a sentence was noticed, so its first syllable is in. */
const ANTES_DA_FALA_MS = 300;
/** A recording that ended without speech (noise that never became words) listens again at once. */
const RETOMAR_SEM_FALA_MS = 250;
/** A failed recording (microphone lost, transcription failed) tries again, waiting longer each time. */
const RETOMAR_APOS_FALHA_MS = [1_000, 2_000, 4_000, 8_000];
/** What only the person can change: opening the microphone again by itself would fail the same way. */
const SEM_REPETIR: ReadonlySet<VoiceInputErrorCode | undefined> = new Set([
  "microphone-blocked",
  "microphone-missing",
  "unavailable",
  "language-unsupported",
] as const);
/** A reply waits this long for the person to finish talking, then plays: steady noise must not hold it. */
const RESPOSTA_ESPERA_MAXIMA_MS = 6_000;
/** A reply paused by a sound never stays paused longer than this without a verdict. */
const DUVIDA_NO_MAXIMO_MS = 6_000;

export function ConversaPorVoz(props: {
  readonly threadKey: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly projectName: string | null;
  /** The agent is still on its turn. */
  readonly aTrabalhar: boolean;
  /** The turn on screen and its reply so far; see `useRespostaDoTurno`. */
  readonly turno: string | null;
  readonly resposta: string;
  /** The approval or question the chat waits on, which only the chat view shows. */
  readonly pergunta: string | null;
  /** The permission request this chat made and still waits on, which the voice can answer. */
  readonly permissao: PedidoPorVoz | null;
  /** Resolves to false when the server did not take the spoken answer. */
  readonly responderPermissao: (
    requestId: string,
    decision: "once" | "decline",
  ) => Promise<boolean>;
  readonly corrida: { readonly runId: string; readonly status: string } | null;
  readonly itens: ReadonlyArray<{ readonly item: ItemDoTurno }>;
  /** The chat's title, which says where the conversation is while another one is on screen. */
  readonly chatTitulo: string | null;
  readonly abrirChat: () => void;
  /** The chat has work its stop button would stop. */
  readonly podeParar: boolean;
  readonly parar: () => void;
  /** Sharing the screen with the chat; null where it cannot be done. */
  readonly ecra: EstadoDaCaixa["ecra"];
  readonly enviar: (text: string, modo: "juntar" | "corrigir") => Promise<void>;
  /** Puts words in the chat's message box, for the person to send. */
  readonly devolver: (texto: string) => void;
}) {
  const gt = useGT();
  const readAloudSettings = useClientSettings((settings) => settings.readAloud);
  const voz = useClientSettings((settings) => settings.jocaLiveVoz);
  const ambienteDestaMaquina = usePrimaryEnvironmentId();
  const locale = useLocale();
  const [fase, setFase] = useState<Fase>("a-ouvir");
  const faseRef = useRef<Fase>("a-ouvir");
  const mudarFase = useStableCallback((proxima: Fase) => {
    faseRef.current = proxima;
    setFase(proxima);
  });

  const ouvido = useOuvidoDaConversa({
    environmentId: props.environmentId,
    projectId: props.projectId,
    projectName: props.projectName,
  });
  const speech = useEnvironmentSpeechInput({
    environmentId: props.environmentId,
    projectId: props.projectId,
    projectName: props.projectName,
    ownerKey: `joca-conversa-voz:${props.threadKey}`,
    readsActivity: true,
    readsLevel: true,
    // Replies play aloud while the microphone stays open; dictation's mute and media pause would silence them.
    keepsAudioPlaying: true,
    // One recording for the whole conversation: nothing said between sentences is lost.
    escutaContinua: true,
    ouvePcm: ouvido.juntar,
    offerSetup: true,
    label: gt`Voice conversation`,
    readDraft: () => ({ text: "", selection: { start: 0, end: 0 } }),
    commitDraft: () => {},
  });

  const nivel = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the latest microphone level to the silence timer, which runs outside React
  useEffect(() => {
    nivel.current = speech.level;
  }, [speech.level]);
  const [deteccao] = useState(criarDeteccaoDeFala);

  // Lists, code and images are not read; positions in the reply count what is said.
  const falada = respostaFalada(props.resposta, !props.aTrabalhar, noChat(gt));
  // What is on screen when the conversation opens is not read; only what comes after.
  const [naAbertura] = useState<Lido>(() => ({ turno: props.turno, ate: falada.length }));
  /** A sound paused the reply and nothing has said yet what it was. `desde` is the first one heard. */
  const duvida = useRef<{ readonly desde: number; readonly somDesde: number } | null>(null);
  /** The pause the turn detector called a finished sentence. */
  const fraseAcabada = useRef<{ readonly desde: number } | null>(null);
  /** The sentence written out at its first pause, while it waits to close. */
  const adiantada = useRef<{
    readonly desde: number;
    readonly texto: Promise<string | null>;
    readonly vigia: (nivel: number) => boolean;
    /** A quiet voice, below what the detector hears, went on after it: it is written out again. */
    seguiu: boolean;
  } | null>(null);
  /** A sentence closed before its pause ran out, kept in case the person was not done. */
  const fechadaCedo = useRef<{
    /** When the usual pause would have closed it. */
    readonly ate: number;
    readonly inicio: number;
    readonly cortado: number;
    readonly texto: string;
  } | null>(null);
  /** The words already dealt with of the sentence now being said. */
  const continuaDe = useRef<string | undefined>(undefined);
  /** What had been read when the person cut in, to go on if it turns out they said nothing. */
  const antesDeCalar = useRef<Lido | null>(null);
  const ecos = useRef(0);
  const conversa = useRef<Conversa | null>(null);
  /** Sentences cut and still being written out. One taken for the message box leaves the map. */
  const aEscrever = useRef(new Map<number, Promise<string>>());
  /** Sentences said and not sent yet. */
  const [porEnviar, setPorEnviar] = useState(0);
  const [aCorrigir, setACorrigir] = useState(false);
  const [rascunho, setRascunho] = useState<string | null>(null);
  /** What was being rewritten on screen, and the sentences not yet sent that it rewrites. */
  const correcao = useRef<{
    readonly original: string;
    readonly trechos: ReadonlySet<number>;
  } | null>(null);
  /** The captions: what the person said (`parcial` while still saying it) and what is read. */
  const [disse, setDisse] = useState({ texto: "", parcial: false });
  const [ouve, setOuve] = useState("");
  const inicioDaFrase = useRef(0);
  /** Where the last sentence was cut, so the next one does not repeat it. */
  const cortadoEm = useRef(0);
  const ultimoTrecho = useRef(0);
  /** What happened to a permission request, for the rules at the next tick. */
  const doPedido = useRef<EventoDaConversa[]>([]);
  /** The notice being said; null while it is the reply that plays. */
  const aDizer = useRef<string | null>(null);
  const { atividade, emFundo } = atividadeDoAgente(props.itens.map(({ item }) => item));
  /** A piece of the reply is being made ready or read. */
  const [aLer, setALer] = useState(false);
  /** Each reading takes a number: one that was overtaken neither starts nor lowers `aLer`. */
  const leituraAtual = useRef(0);
  const [emDuvida, setEmDuvida] = useState(false);
  const marcarDuvida = useStableCallback((som: typeof duvida.current) => {
    duvida.current = som;
    setEmDuvida(som !== null);
  });
  const [silenciado, setSilenciado] = useState(false);
  const silenciadoRef = useRef(false);
  /** False once the conversation ended: nothing more may sound, though what was said still goes. */
  const montado = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells work that finishes late that the conversation is over
  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  // Read Aloud off: Tiny Voca for Portuguese, else the system's own voice in European Portuguese
  // (Windows: Helia), which also reads while Tiny Voca downloads.
  const vozDaConversa = useStableCallback(async () => {
    if (readAloudSettings.provider !== "off") return readAloudSettings;
    const sistema = {
      ...readAloudSettings,
      provider: "system" as const,
      voice: "",
      language: "pt-PT",
    };
    if (!locale.startsWith("pt") || locale === "pt-BR") return sistema;
    const local = await vozDoComputador(
      {
        environmentId: ambienteDestaMaquina ?? props.environmentId,
        voz,
        settings: readAloudSettings,
        aDescarregar: (bytes) =>
          toastManager.add({
            type: "info",
            title: gt`Downloading the Portuguese voice`,
            description: gt`${{ megabytes: Math.ceil(bytes / 1_000_000) }} MB, only this once.`,
          }),
        aoFalhar: () =>
          toastManager.add({
            type: "error",
            title: gt`Could not download the Portuguese voice`,
            description: gt`The system voice reads meanwhile.`,
          }),
      },
      servidorDeVozes,
    ).catch((error) => {
      console.warn("[joca] the Portuguese voice is not available", error);
      return null;
    });
    return local ?? sistema;
  });
  // Asked as the conversation opens, so the first reply already has the voice, loaded.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- downloads or loads the voice when the conversation opens
  useEffect(() => {
    void vozDaConversa().then(warmReadAloud);
  }, [vozDaConversa]);

  const recomecarAOuvir = useStableCallback(() => {
    fraseAcabada.current = null;
    adiantada.current = null;
    fechadaCedo.current = null;
    continuaDe.current = undefined;
    ouvido.limpar();
    deteccao.repor();
    cortadoEm.current = performance.now();
    if (!silenciadoRef.current) void speech.start();
  });

  const lidoNesteTurno = () => {
    const lido = lerLido(props.threadKey, naAbertura);
    return lido.turno === props.turno ? lido.ate : 0;
  };
  /** The rest of this turn's reply is not read. */
  const calarResposta = useStableCallback(() => {
    marcarLido(props.threadKey, { turno: props.turno, ate: Number.POSITIVE_INFINITY });
    if (montado.current) readAloudController.stop();
  });

  const dizer = useStableCallback(async (frase: Frase) => {
    const texto = textoDaFrase(gt, frase, new Date(), locale);
    if (texto === "") return;
    aDizer.current = texto;
    setOuve(texto);
    leituraAtual.current += 1;
    const leitura = leituraAtual.current;
    setALer(true);
    deteccao.repor();
    mudarFase("a-responder");
    const settings = await vozDaConversa();
    // Not if the person cut in, or left the chat, while the voice was being made ready.
    const pode = () =>
      montado.current &&
      leitura === leituraAtual.current &&
      faseRef.current === "a-responder" &&
      duvida.current === null;
    if (pode()) {
      const ateAoFim = await readAloudController.start(
        `${props.threadKey}:voz:aviso`,
        texto,
        // The system voice stands in: it speaks the language these words are written in.
        readAloudSettings.provider === "off" && !locale.startsWith("pt")
          ? { ...settings, language: locale }
          : settings,
      );
      // Only a request heard to its end takes a «yes»: nobody cutting in, stopping the reading or
      // putting another in its place.
      if (frase.tipo === "permissao" && ateAoFim && pode()) {
        const agora = performance.now();
        doPedido.current.push({ tipo: "permissao-lida", id: frase.pedido.id, agora });
      }
    }
    if (leitura === leituraAtual.current) setALer(false);
  });

  const chatAtual = (): ChatDaConversa => ({
    corrida: props.corrida && {
      id: props.corrida.runId,
      estado: estadoDaCorrida(props.corrida.status),
    },
    atividade,
    emFundo,
    pergunta: props.pergunta,
    permissao: props.permissao,
    turno: props.turno,
    resposta: props.resposta,
  });

  /** Spoken requests on their way to the chat. */
  const aEnviar = useRef(0);
  /** Lets the agent use the computer again once nothing said is still on its way. */
  const largarOComputador = () => {
    const atual = conversa.current;
    if (
      aEnviar.current === 0 &&
      (atual === null || (!atual.aFalar && atual.trechos.length === 0 && atual.aCorrigir === null))
    )
      segurarComputadorPorVoz(false);
  };

  /** Tells the rules what happened and does what they ask. */
  const despachar = useStableCallback((evento: EventoDaConversa) => {
    const antes = conversa.current ?? conversaNova(performance.now(), chatAtual());
    const { conversa: depois, efeitos } = passoDaConversa(antes, evento);
    conversa.current = depois;
    setPorEnviar(depois.trechos.length);
    setACorrigir(depois.aCorrigir !== null);
    // «Stop» and the minute running out end a correction too: its box goes with it, and what was
    // typed there waits in the message box.
    if (antes.aCorrigir !== null && depois.aCorrigir === null) {
      const escrito = rascunho?.trim() ?? "";
      const aberta = correcao.current;
      // Stop also throws away what had not left: then the unchanged words are kept too.
      const largada =
        evento.tipo === "parar-pedido" &&
        antes.trechos.some((trecho) => aberta?.trechos.has(trecho.id));
      const pelaPessoa = evento.tipo === "corrigido" || evento.tipo === "corrigir-largado";
      if (!pelaPessoa && escrito !== "" && (largada || escrito !== aberta?.original))
        props.devolver(escrito);
      setRascunho(null);
    }
    if (evento.tipo === "transcrito" && temPalavras(evento.texto)) {
      // A conversation that already closed holds nothing: there would be nobody to let go.
      if (montado.current) segurarComputadorPorVoz(true);
      const antigos = antes.trechos.flatMap((trecho) =>
        trecho.id !== evento.trecho && trecho.texto !== undefined ? [trecho.texto.trim()] : [],
      );
      setDisse({ texto: [...antigos, evento.texto.trim()].join(" "), parcial: false });
    } else if (evento.tipo === "corrigido") {
      setDisse({ texto: evento.texto.trim(), parcial: false });
    }
    for (const efeito of efeitos) {
      if (efeito.tipo === "dizer") {
        if (montado.current) void dizer(efeito.frase);
        continue;
      }
      const calada = antesDeCalar.current;
      antesDeCalar.current = null;
      if (efeito.tipo === "nada") {
        // A cough that cut the reply: it goes on from where it was.
        if (calada !== null) marcarLido(props.threadKey, calada);
      } else if (efeito.tipo === "responder-permissao") {
        const { id, decisao } = efeito;
        void props.responderPermissao(id, decisao).then((feito) => {
          const como = !feito ? "no-ecra" : decisao === "once" ? "aprovado" : "recusado";
          doPedido.current.push({ tipo: "permissao-respondida", como });
        });
      } else if (efeito.tipo === "calar") calarResposta();
      else if (efeito.tipo === "parar") {
        pararComputadorPorVoz();
        calarResposta();
        largarPedidos(props.threadKey);
        if (props.podeParar || antes.pedido?.porComecar === true) props.parar();
      } else {
        aEnviar.current += 1;
        void props
          .enviar(`${JOCA_VOZ_PREFIXO}${efeito.texto}`, efeito.modo)
          .catch((error: unknown) => {
            toastManager.add({
              type: "error",
              title: gt`Could not send what you said`,
              description:
                error instanceof Error ? textoDoEcra(error.message) : textoDoEcra(String(error)),
            });
            const atual = conversa.current;
            if (atual) conversa.current = passoDaConversa(atual, { tipo: "envio-falhou" }).conversa;
          })
          .finally(() => {
            aEnviar.current -= 1;
            largarOComputador();
          });
      }
    }
    largarOComputador();
  });

  const ler = useStableCallback(async () => {
    const ate = lidoNesteTurno();
    const trecho = proximoTrecho(falada.slice(ate), ate === 0, !props.aTrabalhar);
    if (trecho.trim() === "") return;
    const turno = props.turno;
    const lido = { turno, ate: ate + trecho.length };
    aDizer.current = null;
    leituraAtual.current += 1;
    const leitura = leituraAtual.current;
    setALer(true);
    marcarLido(props.threadKey, lido);
    if (ate === 0) ecos.current = 0;
    if (faseRef.current !== "a-responder") {
      deteccao.repor();
      mudarFase("a-responder");
    }
    const settings = await vozDaConversa();
    // A sound heard meanwhile is judged first, and a box that left reads nothing: the piece stays unread.
    if (!montado.current || duvida.current !== null) marcarLido(props.threadKey, { turno, ate });
    else if (leitura !== leituraAtual.current) {
      // Something else took the voice while this piece was made ready: it is still to be read.
      const agora = lerLido(props.threadKey, naAbertura);
      if (agora.turno === turno && agora.ate === lido.ate)
        marcarLido(props.threadKey, { turno, ate });
    } else if (
      // Still wanted: nobody cut in while the voice was being made ready.
      lerLido(props.threadKey, naAbertura).ate === lido.ate &&
      faseRef.current === "a-responder"
    ) {
      const id = `${props.threadKey}:voz:${turno}:${ate}`;
      despachar({ tipo: "li", turno, texto: trecho });
      setOuve(trecho.trim());
      await readAloudController.start(id, trecho, settings);
      const resultado = readAloudController.getSnapshot();
      if (resultado.id === id && resultado.status === "error") {
        // Once is enough: every sentence after it would fail the same way.
        calarResposta();
        toastManager.add({
          type: "error",
          title: gt`Could not read the reply aloud`,
          description: textoDoEcra(resultado.error),
        });
      }
    }
    if (leitura === leituraAtual.current) setALer(false);
  });

  const msDaFrase = () =>
    performance.now() - Math.max(inicioDaFrase.current - ANTES_DA_FALA_MS, cortadoEm.current);
  const opcoesDeFrase = () => (ouvido.turnoPronto() ? DETECCAO_COM_TURNO : DETECCAO_PADRAO);

  const avisarPorEscrever = (error: unknown) => {
    toastManager.add({
      type: "error",
      title: gt`Could not write out what you said`,
      description: error instanceof Error ? textoDoEcra(error.message) : textoDoEcra(String(error)),
    });
    return "";
  };

  /**
   * Cuts the sentence from the recording, which goes on, and has it written out. `silencio` is when
   * the person stopped talking.
   */
  const fecharFrase = useStableCallback((silencio?: number) => {
    const fim = silencio ?? deteccao.silencioDesde() ?? performance.now();
    const ms = msDaFrase();
    const cedo = adiantada.current;
    adiantada.current = null;
    const jaEscrita = cedo !== null && !cedo.seguiu ? cedo.texto : null;
    cortadoEm.current = performance.now();
    fraseAcabada.current = null;
    mudarFase("a-ouvir");
    ultimoTrecho.current += 1;
    const trecho = ultimoTrecho.current;
    const inicio = inicioDaFrase.current;
    despachar({ tipo: "fala-fechada", trecho, inicio, fim, continua: continuaDe.current });
    continuaDe.current = undefined;
    const escrito = ouvido.transcrever(ms, jaEscrita).catch(avisarPorEscrever);
    aEscrever.current.set(trecho, escrito);
    void escrito.then((texto) => {
      // The conversation closed meanwhile and took this sentence for the message box.
      if (!aEscrever.current.delete(trecho)) return;
      despachar({ tipo: "transcrito", trecho, texto, agora: performance.now() });
    });
  });
  /**
   * The first pause: asks whether the sentence is over and writes it out meanwhile. One the app
   * answers by itself, or that only says stop, closes at once. `jaOuvida` is what the same sound
   * was just heard to say.
   */
  const julgarPausa = useStableCallback(async (jaOuvida?: string) => {
    const desde = deteccao.silencioDesde();
    if (desde === null) return;
    const { silencioMs } = opcoesDeFrase();
    const texto =
      jaOuvida === undefined ? ouvido.espreitar(msDaFrase()) : Promise.resolve(jaOuvida);
    if (texto !== null) {
      const vigia = criarVigiaDaPausa(deteccao.limiarDaSala(opcoesDeFrase()));
      adiantada.current = { desde, texto, vigia, seguiu: vigia(nivel.current) };
      // The computer does not wait for the turn detector: «pára» stops it, other words hold it.
      void texto.then((dito) => {
        if (dito === null || !montado.current || deteccao.silencioDesde() !== desde) return;
        if (soDizParar(dito, false)) pararComputadorPorVoz();
        else if (temPalavras(dito)) segurarComputadorPorVoz(true);
      });
    }
    const acabou = await ouvido.acabouAFrase();
    if (deteccao.silencioDesde() !== desde) return;
    if (acabou) fraseAcabada.current = { desde };
    const dito = await texto;
    const atual = conversa.current;
    if (dito === null || atual === null || deteccao.silencioDesde() !== desde) return;
    // A quieter voice went on while it was written out: the sentence closes as usual, whole.
    if (adiantada.current?.desde !== desde || adiantada.current.seguiu) return;
    if (!montado.current || faseRef.current !== "a-falares") return;
    if (temPalavras(dito)) {
      const antes = atual.trechos.flatMap((trecho) =>
        trecho.texto === undefined ? [] : [trecho.texto.trim()],
      );
      setDisse({ texto: [...antes, dito.trim()].join(" "), parcial: true });
    }
    if (!podeFecharJa(atual, dito, acabou)) return;
    fechadaCedo.current = {
      ate: desde + (acabou ? FECHO_DE_FRASE_ACABADA_MS : silencioMs),
      inicio: inicioDaFrase.current,
      cortado: cortadoEm.current,
      texto: dito,
    };
    deteccao.repor();
    fecharFrase(desde);
  });

  /**
   * A sound that began before the usual pause of a sentence closed early ran out: the person had not
   * finished, so what is written out next is the whole sentence.
   */
  const continuarAFrase = (somDesde: number): boolean => {
    const cedo = fechadaCedo.current;
    fechadaCedo.current = null;
    if (cedo === null || somDesde >= cedo.ate) return false;
    inicioDaFrase.current = cedo.inicio;
    cortadoEm.current = cedo.cortado;
    continuaDe.current = cedo.texto;
    return true;
  };

  /** The person is talking over the voice: it stops, and what they are saying goes on as a sentence. */
  const cederAVez = useStableCallback((): boolean => {
    inicioDaFrase.current = duvida.current?.desde ?? performance.now();
    const continuou = continuarAFrase(inicioDaFrase.current);
    marcarDuvida(null);
    if (aDizer.current !== null) readAloudController.stop();
    else {
      antesDeCalar.current = lerLido(props.threadKey, naAbertura);
      calarResposta();
    }
    mudarFase("a-falares");
    despachar({ tipo: "fala-comecou" });
    return continuou;
  });
  const retomarResposta = useStableCallback(() => {
    marcarDuvida(null);
    deteccao.repor();
    void readAloudController.resume();
  });
  const avaliarSom = useStableCallback(async () => {
    const som = duvida.current;
    if (som === null) return;
    const desde = deteccao.silencioDesde();
    const duracao = (desde ?? performance.now()) - som.somDesde;
    // A little before the sound was noticed, so its first syllable is in.
    const texto = await ouvido.oQueSeOuviu(performance.now() - som.desde + 300);
    if (duvida.current !== som) return;
    const era = oQueInterrompeu(texto, duracao, aDizer.current ?? falada);
    if (era === "words") {
      const continuou = cederAVez();
      // The quiet may have run out while the words were written out: nothing would close it later.
      if (!deteccao.aFalar()) fecharFrase();
      // Those words are the whole sentence only if nothing was added to it or said after them.
      else if (continuou || desde === null || deteccao.silencioDesde() !== desde || texto === null)
        void julgarPausa();
      else void julgarPausa(texto);
      return;
    }
    if (era === "echo") ecos.current += 1;
    retomarResposta();
  });

  /**
   * The conversation ended, or lost the microphone mid-sentence. Whole sentences go on to the chat
   * as always; with one left unfinished, everything not sent goes to the message box instead:
   * nothing half said leaves by itself.
   */
  const recolher = useStableCallback(() => {
    const som = duvida.current;
    // Whatever was judging a sound over the reply has nothing left to do.
    duvida.current = null;
    let aMeio: Promise<string> | null = null;
    if (faseRef.current === "a-falares")
      aMeio = ouvido.transcrever(msDaFrase()).catch(avisarPorEscrever);
    else if (som !== null) {
      // Not judged yet. A short sound that already ended is a cough; the reply's voice stays out.
      const calado = deteccao.silencioDesde();
      const duracao = (calado ?? performance.now()) - som.somDesde;
      const lida = aDizer.current ?? falada;
      if (calado === null || oQueInterrompeu(null, duracao, lida) === "words") {
        const ms = performance.now() - Math.max(som.desde - ANTES_DA_FALA_MS, cortadoEm.current);
        aMeio = ouvido.transcrever(ms).then(
          (texto) => (oQueInterrompeu(texto, duracao, lida) === "words" ? texto : ""),
          // Never judged, so it may be only noise: failing to write it out is no lost sentence.
          () => "",
        );
      }
    }
    // A sentence being rewritten is not finished either.
    const aCorrigir = rascunho !== null || (conversa.current?.aCorrigir ?? null) !== null;
    if (aMeio === null && !aCorrigir) return;
    // A rewrite takes the place of what it rewrote, where that had not left.
    const escrito = rascunho?.trim() ?? "";
    const reescrita = escrito !== "" && escrito !== correcao.current?.original;
    const trechos = (conversa.current?.trechos ?? []).filter(
      (trecho) => !(reescrita && correcao.current?.trechos.has(trecho.id)),
    );
    // Nothing of it is left to send; what the conversation knows of the chat stays.
    const atual = conversa.current;
    conversa.current = atual && {
      ...atual,
      trechos: [],
      aFalar: false,
      aCorrigir: null,
      seguroDesde: null,
    };
    const prontos = trechos.flatMap((trecho) => (trecho.texto === undefined ? [] : [trecho.texto]));
    const porEscrever = trechos.flatMap((trecho) =>
      trecho.texto === undefined ? [aEscrever.current.get(trecho.id) ?? ""] : [],
    );
    aEscrever.current.clear();
    const paraACaixa = (textos: ReadonlyArray<string>) => {
      const ditas = textos.filter(temPalavras).map((texto) => texto.trim());
      if (ditas.length > 0) props.devolver(ditas.join(" "));
    };
    // What is already written does not wait for what is not.
    paraACaixa(reescrita ? [escrito, ...prontos] : prontos);
    void Promise.all([...porEscrever, aMeio ?? ""]).then(paraACaixa);
  });

  const { start: abrirMicrofone, cancel: fecharMicrofone } = speech;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the microphone with the conversation and releases it and the speaker when it ends
  useEffect(() => {
    void abrirMicrofone();
    return () => {
      fecharMicrofone();
      // A bar that remounts mid-turn keeps the reply playing; ending the conversation stops it.
      if (conversaPorVozAtiva() !== props.threadKey) {
        recolher();
        readAloudController.stop();
        segurarComputadorPorVoz(false);
      }
    };
  }, [abrirMicrofone, fecharMicrofone, recolher, props.threadKey]);

  const ouvir = useStableCallback((agora: number) => {
    if (faseRef.current === "a-responder") {
      const opcoes = ecos.current >= 2 ? DETECCAO_A_INTERROMPER_COM_ECO : DETECCAO_A_INTERROMPER;
      const evento = deteccao.medir(nivel.current, agora, opcoes);
      if (evento === "inicio") {
        // Quiet at once; whether it stays quiet is decided by what follows. A second sound before
        // the verdict is judged with the first, so no word of either is lost.
        const somDesde = agora - opcoes.inicioMs;
        marcarDuvida({ desde: duvida.current?.desde ?? somDesde, somDesde });
        readAloudController.pause();
        return;
      }
      const som = duvida.current;
      if (som === null) return;
      if (
        deteccao.aFalar() &&
        deteccao.silencioDesde() === null &&
        agora - som.somDesde >= FALA_SEGUIDA_MS
      )
        cederAVez();
      else if (evento === "pausa") void avaliarSom();
      else if (agora - som.desde >= DUVIDA_NO_MAXIMO_MS) retomarResposta();
      return;
    }
    const opcoes = opcoesDeFrase();
    const silencio = deteccao.silencioDesde();
    const evento = deteccao.medir(nivel.current, agora, opcoes);
    const cedo = adiantada.current;
    if (cedo !== null && evento !== "fim") {
      // More speech: what was written out at the pause is no longer the whole sentence.
      if (deteccao.silencioDesde() !== cedo.desde) adiantada.current = null;
      else cedo.seguiu = cedo.vigia(nivel.current);
    }
    if (evento === "inicio") {
      fraseAcabada.current = null;
      inicioDaFrase.current = agora - opcoes.inicioMs;
      continuarAFrase(inicioDaFrase.current);
      mudarFase("a-falares");
      despachar({ tipo: "fala-comecou" });
      return;
    }
    if (faseRef.current !== "a-falares") return;
    if (evento === "pausa") {
      void julgarPausa();
      return;
    }
    const acabada = fraseAcabada.current;
    if (
      acabada !== null &&
      deteccao.silencioDesde() === acabada.desde &&
      agora - acabada.desde >= FECHO_DE_FRASE_ACABADA_MS
    ) {
      deteccao.repor();
      fecharFrase(acabada.desde);
      return;
    }
    if (evento === "fim") fecharFrase(silencio ?? agora);
  });
  const haPorLerAgora = () => {
    const ate = lidoNesteTurno();
    return proximoTrecho(falada.slice(ate), ate === 0, !props.aTrabalhar).trim() !== "";
  };
  const bater = useStableCallback(() => {
    const agora = performance.now();
    for (const evento of doPedido.current.splice(0)) despachar(evento);
    ouvir(agora);
    despachar({
      tipo: "tique",
      agora,
      chat: chatAtual(),
      vozAFalar: faseRef.current === "a-responder",
      porLer: haPorLerAgora(),
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the silence that closes a sentence, and the wait before a notice, are time passing
  useEffect(() => {
    const tick = window.setInterval(bater, TICK_MS);
    return () => window.clearInterval(tick);
  }, [bater]);

  const estadoDaLeitura = useSyncExternalStore(
    readAloudController.subscribe,
    () => readAloudController.getSnapshot().status,
  );
  const haPorLer = haPorLerAgora();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each sentence of the reply as it arrives, one after the other
  useEffect(() => {
    if (aLer || emDuvida) return;
    // A bar that remounted finds its own sentence still playing.
    const nossa = readAloudController.getSnapshot().id?.startsWith(`${props.threadKey}:voz:`);
    if (nossa && estadoDaLeitura !== "error") {
      // A sound had paused it when the bar went away: nothing would resume it now.
      if (estadoDaLeitura === "paused") void readAloudController.resume();
      if (faseRef.current !== "a-responder") mudarFase("a-responder");
      return;
    }
    if (!haPorLer) {
      if (fase !== "a-responder") return;
      // The microphone stays open; only what it took for speech under the voice is dropped.
      deteccao.repor();
      // The reply was heard out: what comes next is not the rest of the question it answered.
      fechadaCedo.current = null;
      mudarFase("a-ouvir");
      return;
    }
    if (fase !== "a-falares") {
      void ler();
      return;
    }
    const timer = window.setTimeout(() => {
      // Steady noise must not hold the reply; what was said so far is kept, not thrown away.
      deteccao.repor();
      fecharFrase();
      void ler();
    }, RESPOSTA_ESPERA_MAXIMA_MS);
    return () => window.clearTimeout(timer);
  }, [
    haPorLer,
    fase,
    aLer,
    emDuvida,
    estadoDaLeitura,
    props.threadKey,
    fecharFrase,
    mudarFase,
    deteccao,
    ler,
  ]);

  // Failed recordings in a row; past the last wait the conversation stops retrying and offers a button.
  const [falhas, setFalhas] = useState(0);
  const faseDoMicrofone = speech.state.phase;
  const semFala = speech.state.phase === "error" && speech.state.errorCode === "no-speech";
  const falhou = speech.state.phase === "error" && !semFala;
  // The computer said it cannot listen, or has no voice model yet: asking again changes nothing.
  const estadoDaVoz = speech.status;
  const semVoz = !estadoDaVoz
    ? null
    : !estadoDaVoz.supported
      ? estadoDaVoz.reason
      : estadoDaVoz.state === "missing-model"
        ? gt`Download a voice model in Settings → Voice and screen.`
        : null;
  const desistiu =
    semVoz !== null ||
    (falhou && (SEM_REPETIR.has(speech.state.errorCode) || falhas >= RETOMAR_APOS_FALHA_MS.length));

  // A recording that works again clears the failures counted before it.
  if (faseDoMicrofone === "recording" && falhas !== 0) setFalhas(0);

  /** The recording ended by itself with the person mid-sentence. */
  const guardarAMeio = useStableCallback(() => {
    if (faseRef.current !== "a-falares") return;
    recolher();
    nivel.current = 0;
    adiantada.current = null;
    fraseAcabada.current = null;
    fechadaCedo.current = null;
    continuaDe.current = undefined;
    deteccao.repor();
    mudarFase("a-ouvir");
    setPorEnviar(0);
    setACorrigir(false);
    setRascunho(null);
    largarOComputador();
  });
  // Before the effect below, which would close the sentence and send it.
  const cortado = faseDoMicrofone === "transcribing" || falhou;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a lost microphone is an event of the recorder
  useEffect(() => {
    if (cortado) guardarAMeio();
  }, [cortado, guardarAMeio]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the microphone open after a recording ends by itself: a lost microphone, a model that was not ready
  useEffect(() => {
    if ((faseDoMicrofone !== "idle" && faseDoMicrofone !== "error") || silenciado) return;
    // What was being said when the microphone stopped is still in the tape.
    if (faseRef.current === "a-falares") fecharFrase();
    if (desistiu) return;
    const espera = falhou
      ? (RETOMAR_APOS_FALHA_MS[falhas] ?? RETOMAR_SEM_FALA_MS)
      : RETOMAR_SEM_FALA_MS;
    const timer = window.setTimeout(() => {
      if (falhou) setFalhas((atual) => atual + 1);
      if (faseDoMicrofone === "error") fecharMicrofone();
      recomecarAOuvir();
    }, espera);
    return () => window.clearTimeout(timer);
  }, [
    faseDoMicrofone,
    fecharFrase,
    fecharMicrofone,
    falhou,
    falhas,
    desistiu,
    silenciado,
    recomecarAOuvir,
  ]);

  const tentarDeNovo = useStableCallback(() => {
    setFalhas(0);
    fecharMicrofone();
    mudarFase("a-ouvir");
    recomecarAOuvir();
  });

  const alternarMicrofone = useStableCallback(() => {
    const desligar = !silenciadoRef.current;
    silenciadoRef.current = desligar;
    setSilenciado(desligar);
    if (desligar) {
      adiantada.current = null;
      fechadaCedo.current = null;
      if (duvida.current !== null) retomarResposta();
      fecharMicrofone();
      deteccao.repor();
      if (faseRef.current === "a-falares") {
        mudarFase("a-ouvir");
        despachar({ tipo: "fala-largada" });
      }
      return;
    }
    setFalhas(0);
    recomecarAOuvir();
  });

  /** The stop button: like saying stop, it ends the voice and the agent's work. */
  const pararTudo = useStableCallback(() => {
    if (faseRef.current === "a-responder") {
      marcarDuvida(null);
      deteccao.repor();
      mudarFase("a-ouvir");
    }
    despachar({ tipo: "parar-pedido" });
  });

  const aResponder = fase === "a-responder";
  const aPensar = porEnviar > 0 || props.aTrabalhar;
  const aTrabalharNisto = props.aTrabalhar && atividade !== null && atividade !== "pensar";

  const olho: EstadoDoOlho = aResponder
    ? "speaking"
    : silenciado
      ? "sleeping"
      : fase === "a-falares"
        ? "listening"
        : aPensar
          ? "thinking"
          : "idle";

  const [titulo, dica] = aResponder
    ? [gt`Speaking`, gt`Talk or tap Stop to stop`]
    : props.pergunta !== null
      ? [gt`The chat needs you`, gt`Answer it in the chat`]
      : silenciado
        ? [gt`Microphone off`, gt`Turn the microphone on to talk`]
        : desistiu
          ? [gt`The microphone stopped`, semVoz ?? speech.state.error ?? null]
          : falhou
            ? [gt`The microphone stopped. Trying again…`, null]
            : aCorrigir
              ? [gt`Waiting for your correction`, null]
              : fase === "a-falares"
                ? [gt`Listening to you`, gt`I'll send it when you pause`]
                : porEnviar > 0
                  ? [gt`Thinking`, gt`Got it, sending…`]
                  : props.permissao !== null
                    ? [
                        gt`The chat needs you`,
                        props.permissao.porVoz
                          ? gt`Say yes or no, or answer in the chat`
                          : gt`Answer it in the chat`,
                      ]
                    : aTrabalharNisto
                      ? [gt`Working`, gt`Say “stop” to cancel`]
                      : aPensar
                        ? [gt`Thinking`, gt`Preparing the reply`]
                        : speech.state.phase === "preparing"
                          ? [gt`Getting the microphone ready…`, null]
                          : [gt`Listening to you`, gt`Talk whenever you like`];

  // How loud the reply plays, for the eye and the wave; only the read-aloud controller knows it.
  const [nivelDaVoz, setNivelDaVoz] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the playback level while a reply is read aloud
  useEffect(() => {
    if (!aResponder) return;
    const parar = readAloudController.subscribeLevel(setNivelDaVoz);
    return () => {
      parar();
      setNivelDaVoz(0);
    };
  }, [aResponder]);
  const nivelMostrado = aResponder ? nivelDaVoz : silenciado ? 0 : speech.level;

  const caixa: EstadoDaCaixa = {
    olho,
    nivel: nivelMostrado,
    titulo,
    dica,
    falaOAssistente: aResponder,
    silenciado,
    desistiu,
    podeParar: aResponder || aPensar,
    disse: disse.texto,
    ecra: props.ecra,
    podeCorrigir: disse.texto !== "" && !disse.parcial && fase !== "a-falares",
    ouve,
    rascunho,
    escreverRascunho: setRascunho,
    alternarMicrofone,
    parar: pararTudo,
    tentarDeNovo,
    terminar: fecharConversaPorVoz,
    comecarCorrecao: () => {
      const trechos = conversa.current?.trechos.flatMap((trecho) =>
        trecho.texto === undefined ? [] : [trecho.id],
      );
      correcao.current = { original: disse.texto, trechos: new Set(trechos) };
      despachar({ tipo: "corrigir-comecou", agora: performance.now() });
    },
    largarCorrecao: () => {
      setRascunho(null);
      despachar({ tipo: "corrigir-largado", agora: performance.now() });
    },
    corrigir: (texto) => {
      setRascunho(null);
      despachar({
        tipo: "corrigido",
        texto,
        depois: gt`No, I meant: ${{ said: texto.trim() }}`,
        agora: performance.now(),
      });
    },
  };
  useJanelaDaConversa(caixa, {
    threadKey: props.threadKey,
    titulo: props.chatTitulo,
    abrir: props.abrirChat,
  });
  const lugar = useLugarDaCaixa(props.threadKey);
  return lugar === null
    ? createPortal(
        <BarraDaConversa caixa={caixa} chat={props.chatTitulo} abrirChat={props.abrirChat} />,
        document.body,
      )
    : createPortal(<CaixaDaConversa {...caixa} focar />, lugar);
}
