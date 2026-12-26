// oxlint-disable effecttsgo/global-timers, effecttsgo/global-console -- runs in the app's UI, outside an Effect runtime.
// JOCA: VOZ-LIVE — the hands-free voice conversation with a chat, without a screen: each sentence
// is cut from the sound, written out and handed to the shared rules; the reply is read as it
// arrives; talking over it stops it. The same turns as the web's `ConversaPorVoz`, for a client
// that gives it a microphone, a voice and a chat.
//
// What it adds, for a phone: an interruption (a call, the app out of sight, a lost computer) ends
// the listening at once and puts every word not yet sent in the message box; and a microphone
// with no echo cancellation does not listen while the reply plays.
import type { ReadAloudSettings } from "@t3tools/contracts";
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
} from "@t3tools/shared/jocaConversa";
import {
  criarDeteccaoDeFala,
  criarMedidorDeNivel,
  criarVigiaDaPausa,
  DETECCAO_A_INTERROMPER,
  DETECCAO_A_INTERROMPER_COM_ECO,
  DETECCAO_COM_TURNO,
  DETECCAO_PADRAO,
  FALA_SEGUIDA_MS,
  FECHO_DE_FRASE_ACABADA_MS,
} from "@t3tools/shared/jocaDeteccaoDeFala";
import {
  oQueInterrompeu,
  proximoTrecho,
  respostaFalada,
  temPalavras,
} from "@t3tools/shared/jocaFala";
import * as Schema from "effect/Schema";

import type { ReadAloudController } from "../../readAloud.ts";
import { AMOSTRAS_POR_SEGUNDO, type Ouvido } from "./ouvido.ts";

const TICK_MS = 100;
/** Sound kept from before a sentence was noticed, so its first syllable is in. */
const ANTES_DA_FALA_MS = 300;
/** A microphone that failed to open tries again, waiting longer each time. */
const RETOMAR_APOS_FALHA_MS = [1_000, 2_000, 4_000, 8_000];
/** A reply waits this long for the person to finish talking, then plays: steady noise must not hold it. */
const RESPOSTA_ESPERA_MAXIMA_MS = 6_000;
/** A reply paused by a sound never stays paused longer than this without a verdict. */
const DUVIDA_NO_MAXIMO_MS = 6_000;
/** Without echo cancellation, the tail of the voice still in the air is not listened to either. */
const CAUDA_DA_VOZ_MS = 300;

export interface ChatDaConversaPorVoz {
  /** The agent is still on its turn. */
  readonly aTrabalhar: boolean;
  /** The person's message that opened the turn, and its reply so far. */
  readonly turno: string | null;
  readonly resposta: string;
  /** The approval or question the chat waits on, which only the chat shows. */
  readonly pergunta: string | null;
  /** The permission request this chat made and still waits on, which the voice can answer. */
  readonly permissao: PedidoPorVoz | null;
  readonly corrida: { readonly runId: string; readonly status: string } | null;
  readonly itens: ReadonlyArray<{ readonly item: ItemDoTurno }>;
  /** The chat has work its stop button would stop. */
  readonly podeParar: boolean;
}

export type MotivoDaInterrupcao =
  /** A call, another app taking the microphone, or the system. */
  | "interrompida"
  /** The app left the screen, or the screen locked. */
  | "fora-do-ecra"
  /** The computer that writes out and speaks is not reachable. */
  | "sem-computador";

export type FalhaDaConversa = "transcrever" | "enviar" | "ler";

/** The person said no to the microphone: asking again is theirs to do. */
export class MicrofoneRecusado extends Schema.TaggedError<MicrofoneRecusado>()(
  "MicrofoneRecusado",
  {},
) {
  override get message() {
    return "Microphone permission was not granted.";
  }
}

export interface PortasDaConversaPorVoz {
  /** Says which chat this is, for the reading's ids. */
  readonly chave: string;
  readonly agora: () => number;
  readonly chat: () => ChatDaConversaPorVoz;
  readonly ouvido: Ouvido;
  readonly microfone: {
    /** Opens it, with the system's echo cancellation where there is one. */
    readonly ligar: () => Promise<{ readonly ecoCancelado: boolean }>;
    readonly desligar: () => void;
  };
  readonly voz: ReadAloudController;
  /** The voice for this conversation; `aviso` for words the app itself wrote. */
  readonly definicoes: (para: "aviso" | "resposta") => Promise<ReadAloudSettings>;
  readonly frase: (frase: Frase) => string;
  /** Said once where a reply has something that is only shown. */
  readonly noChat: () => string;
  /** «No, I meant: …», for a sentence the person rewrote after it was sent. */
  readonly queriaDizer: (texto: string) => string;
  /** Sends a sentence to the chat; rejects once the words went back to the box. */
  readonly enviar: (texto: string, modo: "juntar" | "corrigir") => Promise<void>;
  /** Takes back the requests that have not left, for the box; see the send queue. */
  readonly recolherPedidos: () => void;
  /** "Stop": nothing that could not get through is sent later. */
  readonly largarPedidos: () => void;
  /** Resolves to false when the server did not take the spoken answer. */
  readonly responderPermissao: (
    requestId: string,
    decision: "once" | "decline",
  ) => Promise<boolean>;
  readonly pararTrabalho: () => void;
  /** Puts words in the chat's message box, for the person to send. */
  readonly devolver: (texto: string) => void;
  /**
   * Keeps the sound of a sentence in the audio queue, which writes it out once a computer can.
   * What it returns takes it back, for words that arrived after all; false when it is too late
   * and the queue is the one that puts them in the box.
   */
  readonly guardarAudio: (s16le: Uint8Array) => () => Promise<boolean>;
  /** Nothing is heard until the person asks again: the sound goes back to the app and others. */
  readonly largarSom: () => void;
  readonly avisar: (falha: FalhaDaConversa, erro: unknown) => void;
}

export type SituacaoDaConversa =
  | "a-falar"
  | "pergunta"
  | "silenciado"
  | "desistiu"
  | "a-tentar"
  | "correcao"
  | "a-ouvir-te"
  | "a-enviar"
  | "permissao-voz"
  | "permissao-ecra"
  | "a-trabalhar"
  | "a-pensar"
  | "a-preparar"
  | "a-ouvir"
  | MotivoDaInterrupcao;

export interface RetratoDaConversa {
  readonly situacao: SituacaoDaConversa;
  readonly aResponder: boolean;
  readonly silenciado: boolean;
  /** The microphone is open and what it hears counts. */
  readonly aOuvir: boolean;
  readonly interrompida: MotivoDaInterrupcao | null;
  readonly erroDoMicrofone: string | null;
  /** The captions: what the person said (`parcial` while still saying it) and what is read. */
  readonly disse: string;
  readonly podeCorrigir: boolean;
  readonly ouve: string;
  readonly podeParar: boolean;
  /** False where the reply must be stopped by touch: the microphone would hear it. */
  readonly ecoCancelado: boolean;
}

type Fase = "a-ouvir" | "a-falares" | "a-responder";
type Microfone = "fechado" | "a-abrir" | "aberto" | "falhou";

const recusado = Schema.is(MicrofoneRecusado);

export function criarConversaPorVoz(portas: PortasDaConversaPorVoz) {
  const { ouvido, voz, agora } = portas;
  const deteccao = criarDeteccaoDeFala();
  let medidor = criarMedidorDeNivel(AMOSTRAS_POR_SEGUNDO);
  let nivel = 0;
  let fase: Fase = "a-ouvir";
  let ecoCancelado = true;
  let microfone: Microfone = "fechado";
  let erroDoMicrofone: string | null = null;
  let falhas = 0;
  let repetirEm: number | null = null;
  /** The microphone was given up and the sound is still held, for what may yet be read. */
  let somPorDevolver = false;
  let silenciado = false;
  let interrompida: MotivoDaInterrupcao | null = null;
  /** False once the conversation ended: nothing more may sound, though what was said is kept. */
  let montado = true;
  /** Bumped by an interruption: work started before it no longer reaches the rules. */
  let geracao = 0;
  let relogio: ReturnType<typeof setInterval> | null = null;

  /** A sound paused the reply and nothing has said yet what it was. */
  let duvida: { readonly desde: number; readonly somDesde: number } | null = null;
  /** The pause the turn detector called a finished sentence. */
  let fraseAcabada: { readonly desde: number } | null = null;
  /** The sentence written out at its first pause, while it waits to close. */
  let adiantada: {
    readonly desde: number;
    readonly texto: Promise<string | null>;
    readonly vigia: (nivel: number) => boolean;
    seguiu: boolean;
  } | null = null;
  /** A sentence closed before its pause ran out, kept in case the person was not done. */
  let fechadaCedo: {
    readonly ate: number;
    readonly inicio: number;
    readonly cortado: number;
    readonly texto: string;
  } | null = null;
  let continuaDe: string | undefined;
  /** What had been read when the person cut in, to go on if it turns out they said nothing. */
  let antesDeCalar: { readonly turno: string | null; readonly ate: number } | null = null;
  let ecos = 0;
  let conversa: Conversa | null = null;
  let porEnviar = 0;
  let aCorrigir = false;
  /** The sentence being rewritten on screen: what it was, what it is now and what it rewrites. */
  let correcao: {
    readonly original: string;
    readonly trechos: ReadonlySet<number>;
    texto: string;
  } | null = null;
  let disse = { texto: "", parcial: false };
  let ouve = "";
  let inicioDaFrase = 0;
  let cortadoEm = 0;
  let ultimoTrecho = 0;
  const doPedido: EventoDaConversa[] = [];
  /** The notice being said; null while it is the reply that plays. */
  let aDizer: string | null = null;
  /** A piece of the reply is being made ready or read. */
  let aLer = false;
  /** Bumped by each reading and by what cuts one: an older one touches nothing when it ends. */
  let leituraAtual = 0;
  /** Since when a reply is ready while the person is still talking. */
  let esperaPorLer: number | null = null;
  /** Without echo cancellation, nothing is heard until this moment after the voice. */
  let surdoAte = 0;
  /** Sentences cut and still being written out, with their sound. */
  const aEscrever = new Map<
    number,
    { readonly audio: Uint8Array; readonly escrito: Promise<string | null> }
  >();

  // How much of a turn's reply was already read; what is on screen at the start is not read.
  let lido: { readonly turno: string | null; readonly ate: number } = { turno: null, ate: 0 };

  const falada = () => {
    const chat = portas.chat();
    return respostaFalada(chat.resposta, !chat.aTrabalhar, portas.noChat());
  };
  const lidoNesteTurno = () => (lido.turno === portas.chat().turno ? lido.ate : 0);
  const haPorLer = () => {
    const ate = lidoNesteTurno();
    return proximoTrecho(falada().slice(ate), ate === 0, !portas.chat().aTrabalhar).trim() !== "";
  };

  const chatDasRegras = (): ChatDaConversa => {
    const chat = portas.chat();
    const { atividade, emFundo } = atividadeDoAgente(chat.itens.map(({ item }) => item));
    return {
      corrida: chat.corrida && {
        id: chat.corrida.runId,
        estado: estadoDaCorrida(chat.corrida.status),
      },
      atividade,
      emFundo,
      pergunta: chat.pergunta,
      permissao: chat.permissao,
      turno: chat.turno,
      resposta: chat.resposta,
    };
  };

  // What the screen shows, told to it only when it changes.
  const ouvintes = new Set<() => void>();
  const situar = (): SituacaoDaConversa => {
    const chat = portas.chat();
    const { atividade } = atividadeDoAgente(chat.itens.map(({ item }) => item));
    if (interrompida !== null) return interrompida;
    if (fase === "a-responder") return "a-falar";
    if (chat.pergunta !== null) return "pergunta";
    if (silenciado) return "silenciado";
    if (microfone === "falhou") return repetirEm === null ? "desistiu" : "a-tentar";
    if (aCorrigir) return "correcao";
    if (fase === "a-falares") return "a-ouvir-te";
    if (porEnviar > 0) return "a-enviar";
    if (chat.permissao !== null) return chat.permissao.porVoz ? "permissao-voz" : "permissao-ecra";
    if (chat.aTrabalhar && atividade !== null && atividade !== "pensar") return "a-trabalhar";
    if (chat.aTrabalhar) return "a-pensar";
    return microfone === "a-abrir" ? "a-preparar" : "a-ouvir";
  };
  const retratar = (): RetratoDaConversa => ({
    situacao: situar(),
    aResponder: fase === "a-responder",
    silenciado,
    aOuvir: microfone === "aberto" && !silenciado && (ecoCancelado || fase !== "a-responder"),
    interrompida,
    erroDoMicrofone,
    disse: disse.texto,
    podeCorrigir:
      interrompida === null && disse.texto !== "" && !disse.parcial && fase !== "a-falares",
    ouve,
    podeParar:
      interrompida === null &&
      (fase === "a-responder" || porEnviar > 0 || portas.chat().aTrabalhar),
    ecoCancelado,
  });
  let retrato: RetratoDaConversa | null = null;
  const publicar = () => {
    const novo = retratar();
    const antes = retrato;
    if (
      antes !== null &&
      (Object.keys(novo) as Array<keyof RetratoDaConversa>).every(
        (chave) => antes[chave] === novo[chave],
      )
    )
      return;
    retrato = novo;
    for (const ouvinte of ouvintes) ouvinte();
  };

  const largarSomSePuder = () => {
    if (!somPorDevolver || fase === "a-responder") return;
    // Between two sentences of a reply still being made, the next one plays on this sound.
    if (portas.chat().aTrabalhar && lidoNesteTurno() !== Number.POSITIVE_INFINITY) return;
    somPorDevolver = false;
    portas.largarSom();
  };

  const mudarFase = (proxima: Fase) => {
    const acabouDeResponder = fase === "a-responder" && proxima !== "a-responder";
    if (acabouDeResponder && !ecoCancelado) {
      surdoAte = agora() + CAUDA_DA_VOZ_MS;
      ouvido.limpar();
      cortadoEm = agora();
    }
    fase = proxima;
    largarSomSePuder();
  };

  const abrirMicrofone = async () => {
    const minha = geracao;
    microfone = "a-abrir";
    erroDoMicrofone = null;
    repetirEm = null;
    somPorDevolver = false;
    nivel = 0;
    medidor = criarMedidorDeNivel(AMOSTRAS_POR_SEGUNDO);
    publicar();
    try {
      const aberto = await portas.microfone.ligar();
      // Closed, muted or interrupted while it opened: nothing may go on recording.
      if (minha !== geracao || !montado || silenciado) return portas.microfone.desligar();
      ecoCancelado = aberto.ecoCancelado;
      microfone = "aberto";
      falhas = 0;
    } catch (erro) {
      if (minha !== geracao) return;
      console.warn("[joca] the conversation could not open the microphone", erro);
      microfone = "falhou";
      erroDoMicrofone = erro instanceof Error ? erro.message : String(erro);
      const espera = recusado(erro) ? undefined : RETOMAR_APOS_FALHA_MS[falhas];
      repetirEm = espera === undefined ? null : agora() + espera;
      // Given up: the sound goes back, once nothing more is to be read on it.
      somPorDevolver = repetirEm === null;
      largarSomSePuder();
    }
    publicar();
  };
  const fecharMicrofone = () => {
    microfone = "fechado";
    repetirEm = null;
    nivel = 0;
    portas.microfone.desligar();
  };

  const recomecarAOuvir = () => {
    fraseAcabada = null;
    adiantada = null;
    fechadaCedo = null;
    continuaDe = undefined;
    ouvido.limpar();
    deteccao.repor();
    cortadoEm = agora();
    if (!silenciado) void abrirMicrofone();
  };

  const marcarDuvida = (som: typeof duvida) => {
    duvida = som;
  };

  /** The rest of this turn's reply is not read. */
  const calarResposta = () => {
    lido = { turno: portas.chat().turno, ate: Number.POSITIVE_INFINITY };
    if (montado) voz.stop();
  };

  /** Whatever was being read or made ready is no longer the voice's business. */
  const largarLeitura = () => {
    leituraAtual += 1;
    aLer = false;
  };

  const dizer = async (frase: Frase) => {
    const texto = portas.frase(frase);
    if (texto === "") return;
    const minha = geracao;
    leituraAtual += 1;
    const leitura = leituraAtual;
    aDizer = texto;
    ouve = texto;
    aLer = true;
    deteccao.repor();
    mudarFase("a-responder");
    publicar();
    const definicoes = await portas.definicoes("aviso");
    // Not if the person cut in, or left, while the voice was being made ready.
    const pode = () =>
      montado &&
      minha === geracao &&
      leitura === leituraAtual &&
      fase === "a-responder" &&
      duvida === null;
    if (pode()) {
      await voz.start(`${portas.chave}:voz:aviso`, texto, definicoes);
      // Only a request heard to its end takes a «yes»: nobody cutting in.
      if (frase.tipo === "permissao" && pode() && voz.getSnapshot().status === "idle")
        doPedido.push({ tipo: "permissao-lida", id: frase.pedido.id, agora: agora() });
    }
    if (leitura !== leituraAtual) return;
    aLer = false;
    avaliarLeitura();
  };

  /** Spoken requests on their way to the chat. */
  let aEnviar = 0;

  /** Tells the rules what happened and does what they ask. */
  const despachar = (evento: EventoDaConversa) => {
    const antes = conversa ?? conversaNova(agora(), chatDasRegras());
    const { conversa: depois, efeitos } = passoDaConversa(antes, evento);
    conversa = depois;
    porEnviar = depois.trechos.length;
    aCorrigir = depois.aCorrigir !== null;
    if (evento.tipo === "transcrito" && temPalavras(evento.texto)) {
      const antigos = antes.trechos.flatMap((trecho) =>
        trecho.id !== evento.trecho && trecho.texto !== undefined ? [trecho.texto.trim()] : [],
      );
      disse = { texto: [...antigos, evento.texto.trim()].join(" "), parcial: false };
    } else if (evento.tipo === "corrigido") {
      disse = { texto: evento.texto.trim(), parcial: false };
    }
    for (const efeito of efeitos) {
      if (efeito.tipo === "dizer") {
        if (montado) void dizer(efeito.frase);
        continue;
      }
      const calada = antesDeCalar;
      antesDeCalar = null;
      if (efeito.tipo === "nada") {
        // A cough that cut the reply: it goes on from where it was.
        if (calada !== null) lido = calada;
      } else if (efeito.tipo === "responder-permissao") {
        const { id, decisao } = efeito;
        void portas.responderPermissao(id, decisao).then((feito) => {
          const como = !feito ? "no-ecra" : decisao === "once" ? "aprovado" : "recusado";
          doPedido.push({ tipo: "permissao-respondida", como });
        });
      } else if (efeito.tipo === "calar") calarResposta();
      else if (efeito.tipo === "parar") {
        calarResposta();
        portas.largarPedidos();
        if (portas.chat().podeParar || antes.pedido?.porComecar === true) portas.pararTrabalho();
      } else {
        aEnviar += 1;
        void portas
          .enviar(efeito.texto, efeito.modo)
          .catch((erro: unknown) => {
            portas.avisar("enviar", erro);
            if (conversa) conversa = passoDaConversa(conversa, { tipo: "envio-falhou" }).conversa;
          })
          .finally(() => {
            aEnviar -= 1;
          });
      }
    }
    publicar();
  };

  const ler = async () => {
    const chat = portas.chat();
    const ate = lidoNesteTurno();
    const trecho = proximoTrecho(falada().slice(ate), ate === 0, !chat.aTrabalhar);
    if (trecho.trim() === "") return;
    const minha = geracao;
    const turno = chat.turno;
    const marca = { turno, ate: ate + trecho.length };
    leituraAtual += 1;
    const leitura = leituraAtual;
    aDizer = null;
    aLer = true;
    lido = marca;
    if (ate === 0) ecos = 0;
    if (fase !== "a-responder") {
      deteccao.repor();
      mudarFase("a-responder");
    }
    publicar();
    const definicoes = await portas.definicoes("resposta");
    // A sound heard meanwhile is judged first, and a conversation that left reads nothing.
    if (!montado || minha !== geracao || duvida !== null) lido = { turno, ate };
    else if (leitura !== leituraAtual) {
      // Something else took the voice while this piece was made ready: it is still to be read.
      if (lido === marca) lido = { turno, ate };
    } else if (lido.ate === marca.ate && fase === ("a-responder" as Fase)) {
      // Still wanted: nobody cut in while the voice was being made ready.
      const id = `${portas.chave}:voz:${turno}:${ate}`;
      despachar({ tipo: "li", turno, texto: trecho });
      ouve = trecho.trim();
      publicar();
      await voz.start(id, trecho, definicoes);
      const resultado = voz.getSnapshot();
      if (resultado.id === id && resultado.status === "error") {
        // Once is enough: every sentence after it would fail the same way.
        calarResposta();
        portas.avisar("ler", resultado.error);
      }
    }
    if (leitura !== leituraAtual) return;
    aLer = false;
    avaliarLeitura();
  };

  const msDaFrase = () => agora() - Math.max(inicioDaFrase - ANTES_DA_FALA_MS, cortadoEm);
  const opcoesDeFrase = () => (ouvido.turnoPronto() ? DETECCAO_COM_TURNO : DETECCAO_PADRAO);

  /**
   * Cuts the sentence from the recording, which goes on, and has it written out. `silencio` is when
   * the person stopped talking.
   */
  const fecharFrase = (silencio?: number) => {
    const fim = silencio ?? deteccao.silencioDesde() ?? agora();
    const ms = msDaFrase();
    const cedo = adiantada;
    adiantada = null;
    const jaEscrita = cedo !== null && !cedo.seguiu ? cedo.texto : null;
    cortadoEm = agora();
    fraseAcabada = null;
    mudarFase("a-ouvir");
    ultimoTrecho += 1;
    const trecho = ultimoTrecho;
    const minha = geracao;
    despachar({
      tipo: "fala-fechada",
      trecho,
      inicio: inicioDaFrase,
      fim,
      continua: continuaDe,
    });
    continuaDe = undefined;
    const audio = ouvido.ultimos(ms);
    const escrito = ouvido.transcrever(ms, jaEscrita).catch((erro: unknown) => {
      portas.avisar("transcrever", erro);
      return null;
    });
    aEscrever.set(trecho, { audio, escrito });
    void escrito.then((texto) => {
      // An interruption took this sentence for the box.
      if (minha !== geracao) return;
      aEscrever.delete(trecho);
      if (texto === null) portas.guardarAudio(audio);
      despachar({ tipo: "transcrito", trecho, texto: texto ?? "", agora: agora() });
    });
  };

  /**
   * The first pause: asks whether the sentence is over and writes it out meanwhile. One the app
   * answers by itself, or that only says stop, closes at once. `jaOuvida` is what the same sound
   * was just heard to say.
   */
  const julgarPausa = async (jaOuvida?: string) => {
    const desde = deteccao.silencioDesde();
    if (desde === null) return;
    const { silencioMs } = opcoesDeFrase();
    const texto =
      jaOuvida === undefined ? ouvido.espreitar(msDaFrase()) : Promise.resolve(jaOuvida);
    if (texto !== null) {
      const vigia = criarVigiaDaPausa(deteccao.limiarDaSala(opcoesDeFrase()));
      adiantada = { desde, texto, vigia, seguiu: vigia(nivel) };
    }
    const minha = geracao;
    const acabou = await ouvido.acabouAFrase();
    if (minha !== geracao || deteccao.silencioDesde() !== desde) return;
    if (acabou) fraseAcabada = { desde };
    const dito = await texto;
    const atual = conversa;
    if (minha !== geracao || dito === null || atual === null) return;
    if (deteccao.silencioDesde() !== desde) return;
    // A quieter voice went on while it was written out: the sentence closes as usual, whole.
    if (adiantada?.desde !== desde || adiantada.seguiu) return;
    if (!montado || fase !== "a-falares") return;
    if (temPalavras(dito)) {
      const antes = atual.trechos.flatMap((trecho) =>
        trecho.texto === undefined ? [] : [trecho.texto.trim()],
      );
      disse = { texto: [...antes, dito.trim()].join(" "), parcial: true };
      publicar();
    }
    if (!podeFecharJa(atual, dito, acabou)) return;
    fechadaCedo = {
      ate: desde + (acabou ? FECHO_DE_FRASE_ACABADA_MS : silencioMs),
      inicio: inicioDaFrase,
      cortado: cortadoEm,
      texto: dito,
    };
    deteccao.repor();
    fecharFrase(desde);
  };

  /**
   * A sound that began before the usual pause of a sentence closed early ran out: the person had not
   * finished, so what is written out next is the whole sentence.
   */
  const continuarAFrase = (somDesde: number): boolean => {
    const cedo = fechadaCedo;
    fechadaCedo = null;
    if (cedo === null || somDesde >= cedo.ate) return false;
    inicioDaFrase = cedo.inicio;
    cortadoEm = cedo.cortado;
    continuaDe = cedo.texto;
    return true;
  };

  /** The person is talking over the voice: it stops, and what they are saying goes on as a sentence. */
  const cederAVez = (): boolean => {
    inicioDaFrase = duvida?.desde ?? agora();
    const continuou = continuarAFrase(inicioDaFrase);
    marcarDuvida(null);
    if (aDizer !== null) voz.stop();
    else {
      antesDeCalar = lido;
      calarResposta();
    }
    fase = "a-falares";
    despachar({ tipo: "fala-comecou" });
    return continuou;
  };
  const retomarResposta = () => {
    marcarDuvida(null);
    deteccao.repor();
    void voz.resume();
  };
  const avaliarSom = async () => {
    const som = duvida;
    if (som === null) return;
    const desde = deteccao.silencioDesde();
    const duracao = (desde ?? agora()) - som.somDesde;
    // A little before the sound was noticed, so its first syllable is in.
    const texto = await ouvido.oQueSeOuviu(agora() - som.desde + 300);
    if (duvida !== som) return;
    const era = oQueInterrompeu(texto, duracao, aDizer ?? falada());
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
    if (era === "echo") ecos += 1;
    retomarResposta();
  };

  const ouvir = (momento: number) => {
    if (microfone !== "aberto") return;
    if (fase === "a-responder") {
      if (!ecoCancelado) return;
      const opcoes = ecos >= 2 ? DETECCAO_A_INTERROMPER_COM_ECO : DETECCAO_A_INTERROMPER;
      const evento = deteccao.medir(nivel, momento, opcoes);
      if (evento === "inicio") {
        // Quiet at once; whether it stays quiet is decided by what follows. A second sound before
        // the verdict is judged with the first, so no word of either is lost.
        const somDesde = momento - opcoes.inicioMs;
        marcarDuvida({ desde: duvida?.desde ?? somDesde, somDesde });
        voz.pause();
        return;
      }
      const som = duvida;
      if (som === null) return;
      if (
        deteccao.aFalar() &&
        deteccao.silencioDesde() === null &&
        momento - som.somDesde >= FALA_SEGUIDA_MS
      )
        cederAVez();
      else if (evento === "pausa") void avaliarSom();
      else if (momento - som.desde >= DUVIDA_NO_MAXIMO_MS) retomarResposta();
      return;
    }
    if (momento < surdoAte) return;
    const opcoes = opcoesDeFrase();
    const silencio = deteccao.silencioDesde();
    const evento = deteccao.medir(nivel, momento, opcoes);
    const cedo = adiantada;
    if (cedo !== null && evento !== "fim") {
      // More speech: what was written out at the pause is no longer the whole sentence.
      if (deteccao.silencioDesde() !== cedo.desde) adiantada = null;
      else cedo.seguiu = cedo.vigia(nivel);
    }
    if (evento === "inicio") {
      fraseAcabada = null;
      inicioDaFrase = momento - opcoes.inicioMs;
      continuarAFrase(inicioDaFrase);
      mudarFase("a-falares");
      despachar({ tipo: "fala-comecou" });
      return;
    }
    if (fase !== "a-falares") return;
    if (evento === "pausa") {
      void julgarPausa();
      return;
    }
    const acabada = fraseAcabada;
    if (
      acabada !== null &&
      deteccao.silencioDesde() === acabada.desde &&
      momento - acabada.desde >= FECHO_DE_FRASE_ACABADA_MS
    ) {
      deteccao.repor();
      fecharFrase(acabada.desde);
      return;
    }
    if (evento === "fim") fecharFrase(silencio ?? momento);
  };

  /** Reads each sentence of the reply as it arrives, one after the other. */
  const avaliarLeitura = () => {
    if (!montado || interrompida !== null || aLer || duvida !== null) return;
    if (!haPorLer()) {
      esperaPorLer = null;
      if (fase === "a-responder") {
        // The microphone stays open; only what it took for speech under the voice is dropped.
        deteccao.repor();
        // The reply was heard out: what comes next is not the rest of the question it answered.
        fechadaCedo = null;
        mudarFase("a-ouvir");
      }
    } else if (fase !== "a-falares") {
      esperaPorLer = null;
      void ler();
    } else {
      esperaPorLer ??= agora();
      if (agora() - esperaPorLer >= RESPOSTA_ESPERA_MAXIMA_MS) {
        // Steady noise must not hold the reply; what was said so far is kept, not thrown away.
        esperaPorLer = null;
        deteccao.repor();
        fecharFrase();
        void ler();
      }
    }
    publicar();
  };

  const bater = () => {
    if (!montado || interrompida !== null) return;
    const momento = agora();
    for (const evento of doPedido.splice(0)) despachar(evento);
    if (microfone === "falhou" && repetirEm !== null && momento >= repetirEm && !silenciado) {
      falhas += 1;
      recomecarAOuvir();
    }
    ouvir(momento);
    despachar({
      tipo: "tique",
      agora: momento,
      chat: chatDasRegras(),
      vozAFalar: fase === "a-responder",
      porLer: haPorLer(),
    });
    avaliarLeitura();
    // The agent may have finished, or been stopped, with the voice already quiet.
    largarSomSePuder();
  };

  /**
   * Takes everything said and not sent to the message box. Sound not written out yet goes to the
   * audio queue first, so that no try over the network stands between it and safety, and is taken
   * back when its words arrive. `emDuvida` is a sound over the reply that was not judged yet.
   */
  const recolher = async (emDuvida: typeof duvida, emLeitura: string): Promise<void> => {
    // What was being rewritten takes the place of what it rewrote, where that had not left.
    const reescrita = correcao?.texto.trim() ?? "";
    const reescrito = reescrita !== "" && reescrita !== correcao?.original ? correcao : null;
    correcao = null;
    const prontos: Array<string> = [];
    const pendentes: Array<Promise<string | null>> = [];
    const guardar = (audio: Uint8Array, escrever: () => Promise<string | null>) => {
      const retirar = portas.guardarAudio(audio);
      pendentes.push(
        // No words yet, or the queue already has them: nothing for the box from here.
        escrever().then(async (texto) => (texto !== null && (await retirar()) ? texto : null)),
      );
    };
    const transcrever = (ms: number) => ouvido.transcrever(ms).catch(() => null);
    for (const trecho of conversa?.trechos ?? []) {
      if (reescrito?.trechos.has(trecho.id)) continue;
      const pendente = aEscrever.get(trecho.id);
      if (trecho.texto !== undefined) prontos.push(trecho.texto);
      else if (pendente !== undefined) guardar(pendente.audio, () => pendente.escrito);
    }
    aEscrever.clear();
    if (fase === "a-falares") {
      const ms = msDaFrase();
      guardar(ouvido.ultimos(ms), () => transcrever(ms));
    } else if (emDuvida !== null) {
      const calado = deteccao.silencioDesde();
      const duracao = (calado ?? agora()) - emDuvida.somDesde;
      // A short sound that already ended is a cough.
      if (calado === null || oQueInterrompeu(null, duracao, emLeitura) === "words") {
        const ms = agora() - Math.max(emDuvida.desde - ANTES_DA_FALA_MS, cortadoEm);
        guardar(ouvido.ultimos(ms), () =>
          transcrever(ms).then((texto) =>
            // The reply's own voice, or noise, leaves the queue and stays out of the box.
            texto === null || oQueInterrompeu(texto, duracao, emLeitura) === "words" ? texto : "",
          ),
        );
      }
    }
    conversa = null;
    porEnviar = 0;
    aCorrigir = false;
    fase = "a-ouvir";
    const paraACaixa = (textos: ReadonlyArray<string | null>, escrito = "") => {
      const ditos = textos.flatMap((texto) =>
        texto !== null && temPalavras(texto) ? [texto.trim()] : [],
      );
      if (escrito !== "") ditos.push(escrito);
      if (ditos.length > 0) portas.devolver(ditos.join(" "));
    };
    // What is already written does not wait for what is not.
    paraACaixa(prontos, reescrito === null ? "" : reescrita);
    paraACaixa(await Promise.all(pendentes));
  };

  const parar = () => {
    geracao += 1;
    const emDuvida = duvida;
    const emLeitura = aDizer ?? falada();
    largarLeitura();
    duvida = null;
    esperaPorLer = null;
    doPedido.length = 0;
    voz.stop();
    fecharMicrofone();
    portas.largarSom();
    // Asked before what is still being heard, so they go back to the box first.
    portas.recolherPedidos();
    const recolhido = recolher(emDuvida, emLeitura);
    adiantada = null;
    fechadaCedo = null;
    fraseAcabada = null;
    continuaDe = undefined;
    antesDeCalar = null;
    deteccao.repor();
    return recolhido;
  };

  /** Ended or paused: there is nothing to correct any more. */
  const semCorrecao = () => !montado || interrompida !== null;

  return {
    subscrever: (ouvinte: () => void) => {
      ouvintes.add(ouvinte);
      return () => {
        ouvintes.delete(ouvinte);
      };
    },
    retrato: (): RetratoDaConversa => (retrato ??= retratar()),
    /** How loud the person is, from 0 to 1; asked by what moves with it, never pushed. */
    nivel: () => nivel,
    /** Opens the microphone; what the chat already shows is not read. */
    iniciar: () => {
      // A second touch before the screen caught up must not start a second clock.
      if (!montado || relogio !== null) return;
      const chat = portas.chat();
      lido = { turno: chat.turno, ate: falada().length };
      cortadoEm = agora();
      relogio = setInterval(bater, TICK_MS);
      void abrirMicrofone();
    },
    /** Every piece the microphone records: 16 kHz mono. */
    receber: (pcm: Float32Array) => {
      if (microfone !== "aberto") return;
      // With no echo cancellation the reply itself would be heard: none of it is kept.
      if (!ecoCancelado && (fase === "a-responder" || agora() < surdoAte)) {
        nivel = 0;
        return;
      }
      nivel = medidor(pcm);
      ouvido.juntar(pcm);
    },
    /** The chat changed: there may be more to read, or something new to show. */
    mudou: () => {
      if (!montado || interrompida !== null) return;
      avaliarLeitura();
      publicar();
    },
    /** A touch on the voice: it stops, the rest of the reply is not read, and it listens. */
    interromper: () => {
      if (fase !== "a-responder") return;
      duvida = null;
      largarLeitura();
      // A notice is only hushed; a reply is not read further.
      if (aDizer !== null) voz.stop();
      else calarResposta();
      deteccao.repor();
      mudarFase("a-ouvir");
      publicar();
    },
    alternarMicrofone: () => {
      if (interrompida !== null) return;
      silenciado = !silenciado;
      if (silenciado) {
        adiantada = null;
        fechadaCedo = null;
        if (duvida !== null) retomarResposta();
        fecharMicrofone();
        deteccao.repor();
        if (fase === "a-falares") {
          mudarFase("a-ouvir");
          despachar({ tipo: "fala-largada" });
        }
      } else {
        falhas = 0;
        recomecarAOuvir();
      }
      publicar();
    },
    /** The stop button: like saying stop, it ends the voice and the agent's work. */
    pararTudo: () => {
      if (fase === "a-responder") {
        marcarDuvida(null);
        deteccao.repor();
        mudarFase("a-ouvir");
      }
      despachar({ tipo: "parar-pedido" });
    },
    tentarDeNovo: () => {
      falhas = 0;
      // It opens again at once: the sound stays.
      somPorDevolver = false;
      fecharMicrofone();
      mudarFase("a-ouvir");
      recomecarAOuvir();
    },
    comecarCorrecao: () => {
      if (semCorrecao()) return;
      const trechos = conversa?.trechos.flatMap((t) => (t.texto === undefined ? [] : [t.id]));
      correcao = { original: disse.texto, trechos: new Set(trechos), texto: disse.texto };
      despachar({ tipo: "corrigir-comecou", agora: agora() });
    },
    /** What is in the box being rewritten, so an interruption does not throw it away. */
    rascunhar: (texto: string) => {
      if (correcao !== null) correcao.texto = texto;
    },
    largarCorrecao: () => {
      correcao = null;
      if (!semCorrecao()) despachar({ tipo: "corrigir-largado", agora: agora() });
    },
    corrigir: (texto: string) => {
      if (semCorrecao()) return;
      correcao = null;
      despachar({
        tipo: "corrigido",
        texto,
        depois: portas.queriaDizer(texto.trim()),
        agora: agora(),
      });
    },
    /** The microphone closes at once and what was not sent goes to the message box. */
    interromperPor: (motivo: MotivoDaInterrupcao) => {
      if (!montado || interrompida !== null) return Promise.resolve();
      interrompida = motivo;
      const recolhido = parar();
      publicar();
      return recolhido;
    },
    /** Listens again after an interruption; what the chat shows by now is not read. */
    retomar: () => {
      if (!montado || interrompida === null) return;
      interrompida = null;
      lido = { turno: portas.chat().turno, ate: falada().length };
      disse = { texto: "", parcial: false };
      ouve = "";
      falhas = 0;
      recomecarAOuvir();
      publicar();
    },
    /** The conversation ended: the microphone closes and what was not sent goes to the box. */
    fechar: () => {
      if (!montado) return Promise.resolve();
      montado = false;
      if (relogio !== null) clearInterval(relogio);
      relogio = null;
      return interrompida === null ? parar() : Promise.resolve();
    },
  };
}

export type ConversaPorVozSemEcra = ReturnType<typeof criarConversaPorVoz>;
