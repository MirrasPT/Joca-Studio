/**
 * The rules of a voice conversation, as pure functions for web and mobile: what a sentence asks
 * for, which request goes to the agent, and what the app says by itself and when.
 */
import { palavrasDitas, temPalavras } from "./jocaFala.ts";

/** How long after the person stops talking the app says it is on it, if no reply came. */
const VOU_VER_AO_FIM_DE_MS = 1_000;
/** Spoken notices about the work are never closer than this. */
const AVISOS_NO_MINIMO_DE_MS = 20_000;
/** A finished sentence waits this long for the one being said after it, so both go together. */
export const ESPERA_PELO_RESTO_MS = 10_000;
/** A rewrite left open this long no longer holds what was said. */
export const CORRECAO_NO_MAXIMO_MS = 60_000;
const VARIANTES_DE_VOU_VER = 3;
/** A request made while the agent goes on working is spoken after this long, without waiting. */
export const ESPERA_DO_FIM_DO_TRABALHO_MS = 15_000;
/** A «yes» or «no» begun later than this after the request was read is no longer its answer. */
export const RESPOSTA_AO_PEDIDO_MS = 30_000;

export type IntencaoDaFala = "parar" | "calar" | "corrigir" | "juntar";

const dizeres = (texto: string): string =>
  (texto.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((palavra, i, todas) => palavra !== todas[i - 1])
    .join(" ");

const ANTES = /^(?:(?:não|olha|ok|pronto|então|espera|ouve|hey|ó|e|mas) )+/u;
const DEPOIS =
  "(?: (?:já|agora|aí|lá|tudo|por favor|se faz favor|de vez|imediatamente|please|now))*";

// Only a whole sentence that means nothing else stops the work. "para" without the accent is
// also "for" ("para já", "para isso"), so it takes fewer endings than "pára".
const PARAR = new RegExp(
  `^(?:(?:pára|pare|parem)(?: (?:isso|isto|com isso|com tudo|de trabalhar|de fazer isso))?${DEPOIS}` +
    `|para(?: (?:tudo|com isso|com tudo|de trabalhar|de fazer isso|o que estás a fazer))?(?: por favor)?` +
    `|(?:podes|pode) parar(?: (?:com isso|isso))?${DEPOIS}` +
    `|(?:cancela|cancele|cancelar|interrompe|aborta|esquece)(?: (?:isso tudo|isso|isto|o pedido))?${DEPOIS}` +
    `|chega(?: disso| por agora)?` +
    `|(?:stop|cancel)(?: (?:it|that|everything))?${DEPOIS})$`,
  "u",
);
const CALAR = new RegExp(
  `^(?:cala te|cala|silêncio|(?:pára|para|pare) de (?:falar|ler)|não leias(?: mais)?|be quiet|stop talking|shut up)${DEPOIS}$`,
  "u",
);
const CORRIGIR =
  /^(?:(?:não|ah|olha|espera|ups|desculpa) )*(?:eu )?(?:queria dizer|quero dizer|quis dizer|não era isso|não é isso|enganei me|corrige|correção|afinal|aliás|não antes|i meant|i mean|actually)(?: |$)/u;

/** What a sentence said while the agent works asks for. In doubt it joins and cancels nothing. */
export function intencaoDaFala(texto: string): IntencaoDaFala {
  const tudo = dizeres(texto);
  const limpo = tudo.replace(ANTES, "");
  if (CALAR.test(tudo) || CALAR.test(limpo)) return "calar";
  if (PARAR.test(limpo)) return "parar";
  return CORRIGIR.test(tudo) ? "corrigir" : "juntar";
}

export type PerguntaSimples = "horas" | "que-fazes" | "acabaste" | "repete";

const PERGUNTAS: ReadonlyArray<readonly [PerguntaSimples, RegExp]> = [
  ["horas", /^(?:que horas (?:é que )?são|as horas|what time is it)(?: agora)?$/u],
  [
    "que-fazes",
    /^(?:o que (?:é que )?estás a fazer|que estás a fazer|em que (?:é que )?estás|what are you doing)(?: agora)?$/u,
  ],
  [
    "acabaste",
    /^(?:(?:já )?(?:acabaste|terminaste)|já está(?: feito| pronto)?|are you done|is it done)$/u,
  ],
  [
    "repete",
    /^(?:repete(?: lá| isso)?|podes repetir|não percebi|diz (?:lá )?outra vez|repeat(?: that)?|say (?:that )?again)$/u,
  ],
];

// The whole sentence, and nothing else: a «sim» inside a longer one answers nothing.
const SIM =
  /^(?:sim(?: (?:aprovo|autorizo|podes|pode|força|claro|avança))?|aprovo|autorizo|yes|approve)(?: (?:por favor|se faz favor|please))?$/u;
const NAO =
  /^(?:não(?: (?:aprovo|autorizo|podes|pode|faças|faças isso|quero|obrigad[oa]|avances))?|nem (?:penses|pensar)|recuso|no(?: thanks)?|deny)(?: (?:por favor|se faz favor|please))?$/u;

/** A spoken answer to a permission request; null for anything else, doubt included. */
function respostaAoPedido(texto: string): "sim" | "nao" | null {
  const limpo = dizeres(palavrasDitas(texto).join(" "));
  if (NAO.test(limpo)) return "nao";
  return SIM.test(limpo) ? "sim" : null;
}

/** A question the app answers without the agent. Anything more in the sentence goes to it. */
export function perguntaSimples(texto: string): PerguntaSimples | null {
  const limpo = dizeres(texto)
    .replace(/^(?:(?:olha|ok|então|e|ouve|diz me|hey) )+/u, "")
    .replace(/(?: (?:por favor|se faz favor|please))+$/u, "");
  return PERGUNTAS.find(([, forma]) => forma.test(limpo))?.[0] ?? null;
}

// "para" is also "for" and "chega" also "arrives": alone they end a request only once it sounds over.
const PARAR_EM_DUVIDA = /^(?:para|chega)(?: |$)/u;

export type Atividade =
  | "comandos"
  | "alterar-ficheiros"
  | "procurar"
  | "internet"
  | "ler"
  | "agente"
  | "plano"
  | "ferramenta"
  | "pensar";

export interface ItemDoTurno {
  readonly type: string;
  readonly status: string;
  readonly createdBy?: string | undefined;
  readonly toolName?: string | null | undefined;
}

const EM_CURSO = new Set(["pending", "running", "waiting"]);

const atividadeDaFerramenta = (nome: string): Atividade => {
  if (/task|agent|delegate|spawn/iu.test(nome)) return "agente";
  if (/web|fetch|browser/iu.test(nome)) return "internet";
  if (/^(?:read|view|list|ls)/iu.test(nome)) return "ler";
  if (/grep|glob|search/iu.test(nome)) return "procurar";
  if (/edit|write|patch/iu.test(nome)) return "alterar-ficheiros";
  return /bash|shell|exec|command/iu.test(nome) ? "comandos" : "ferramenta";
};

const atividadeDoItem = (item: ItemDoTurno): Atividade | null => {
  switch (item.type) {
    case "command_execution":
      return "comandos";
    case "file_change":
      return "alterar-ficheiros";
    case "file_search":
      return "procurar";
    case "web_search":
      return "internet";
    case "subagent":
      return "agente";
    case "todo_list":
    case "proposed_plan":
      return "plano";
    case "reasoning":
      return "pensar";
    case "dynamic_tool":
      return atividadeDaFerramenta(item.toolName ?? "");
    default:
      return null;
  }
};

/**
 * What the agent is really doing: the newest step still running in the current turn, and the task
 * that outlives a turn (an agent or a command left running).
 */
export function atividadeDoAgente(itens: ReadonlyArray<ItemDoTurno>): {
  readonly atividade: Atividade | null;
  readonly emFundo: Atividade | null;
} {
  let atividade: Atividade | null = null;
  let emFundo: Atividade | null = null;
  for (const item of itens) {
    if (item.type === "user_message" && item.createdBy === "user") atividade = null;
    else if (EM_CURSO.has(item.status)) {
      atividade = atividadeDoItem(item) ?? atividade;
      if (item.type === "subagent") emFundo = "agente";
      else if (item.type === "command_execution") emFundo ??= "comandos";
    }
  }
  return { atividade, emFundo };
}

/** A permission request of this chat, as the voice speaks of it. */
export interface PedidoPorVoz {
  readonly id: string;
  /** False for what a spoken «yes» never approves: paying, buying, deleting, or not shown whole. */
  readonly porVoz: boolean;
  /** The assistant's name, what it wants to do and the request's own words, when known. */
  readonly quem: string | null;
  readonly acao: string;
  readonly detalhe: string;
}

/** What the app says by itself; each client words it in its language. */
export type Frase =
  | { readonly tipo: "vou-ver"; readonly variante: number }
  | { readonly tipo: "aviso" | "a-fazer" | "ainda-nao"; readonly atividade: Atividade | null }
  | {
      readonly tipo:
        | "feito"
        | "sim-feito"
        | "erro"
        | "acabou-com-erro"
        | "parei"
        | "parei-antes"
        | "pergunta"
        | "nada"
        | "horas"
        /** After a spoken answer: done, or not one the voice may approve. */
        | "aprovado"
        | "recusado"
        | "no-ecra";
    }
  | { readonly tipo: "permissao"; readonly pedido: PedidoPorVoz }
  /** Part of a reply already read, said again on request. */
  | { readonly tipo: "resposta"; readonly turno: string | null; readonly texto: string };

export type EstadoDaCorrida = "a-trabalhar" | "bem" | "erro" | "parado";

export function estadoDaCorrida(status: string): EstadoDaCorrida {
  if (status === "completed") return "bem";
  if (status === "failed") return "erro";
  return status === "interrupted" || status === "cancelled" || status === "rolled_back"
    ? "parado"
    : "a-trabalhar";
}

export interface ChatDaConversa {
  readonly corrida: { readonly id: string; readonly estado: EstadoDaCorrida } | null;
  readonly atividade: Atividade | null;
  readonly emFundo: Atividade | null;
  /** The approval or question the chat waits on, if any. */
  readonly pergunta: string | null;
  /** The oldest open permission request made in this chat. */
  readonly permissao: PedidoPorVoz | null;
  /** The message that opened the turn on screen, and its reply so far. */
  readonly turno: string | null;
  readonly resposta: string;
}

export interface Conversa {
  /** Sentences said and not sent yet, in the order they were said. */
  readonly trechos: ReadonlyArray<{
    readonly id: number;
    /** When the person stopped talking. */
    readonly fim: number;
    /** When they started. */
    readonly inicio: number;
    /** What a sentence closed early had said, when this one is that sentence gone on. */
    readonly continua?: string | undefined;
    readonly texto?: string;
    readonly corrige?: boolean;
    /** Rewritten by the person: a late transcript does not replace it. */
    readonly reescrito?: boolean;
  }>;
  /** The person is rewriting what they said, up to the sentence `ate`: nothing is sent meanwhile. */
  readonly aCorrigir: { readonly desde: number; readonly ate: number } | null;
  readonly aFalar: boolean;
  /** Since when a finished request waits for the sentence still being said. */
  readonly seguroDesde: number | null;
  readonly chat: ChatDaConversa;
  /** The last request: what the chat showed when it left, and whether its work has started. */
  readonly pedido: {
    readonly turno: string | null;
    readonly resposta: number;
    readonly corrida: string | null;
    readonly porComecar: boolean;
  } | null;
  readonly vouVerEm: number | null;
  readonly vouVer: number;
  readonly avisoEm: number;
  readonly avisada: Atividade | null;
  readonly porDizer: Frase | null;
  /** The last run seen working, and the last one whose end was dealt with. */
  readonly vista: string | null;
  readonly anunciada: string | null;
  readonly perguntaDita: string | null;
  /** The permission request of this chat being dealt with by voice. */
  readonly permissao: {
    readonly id: string;
    readonly vistaEm: number;
    /** Still to be spoken: now, or once the work ends when something else was said after it. */
    readonly porDizer: "ja" | "no-fim" | null;
    /**
     * Set while a «yes» or «no» is taken as its answer: when it began to be spoken, and when it
     * had been read whole.
     */
    readonly resposta: { readonly ditaEm: number; readonly lidaEm: number | null } | null;
  } | null;
  /** The last thing said, for "repeat". */
  readonly dita: Frase | null;
}

export function conversaNova(agora: number, chat: ChatDaConversa): Conversa {
  return {
    trechos: [],
    aCorrigir: null,
    aFalar: false,
    seguroDesde: null,
    chat,
    pedido: null,
    vouVerEm: null,
    vouVer: 0,
    avisoEm: agora,
    avisada: null,
    porDizer: null,
    vista: null,
    anunciada:
      chat.corrida !== null && chat.corrida.estado !== "a-trabalhar" ? chat.corrida.id : null,
    perguntaDita: null,
    permissao: null,
    dita: null,
  };
}

export type EventoDaConversa =
  | { readonly tipo: "fala-comecou" }
  /** A sentence ended and is being transcribed. */
  | {
      readonly tipo: "fala-fechada";
      readonly trecho: number;
      readonly inicio: number;
      readonly fim: number;
      readonly continua?: string | undefined;
    }
  /** The sound turned out to be a cough or the reply's own echo. */
  | { readonly tipo: "fala-largada" }
  | {
      readonly tipo: "transcrito";
      readonly trecho: number;
      readonly texto: string;
      readonly agora: number;
    }
  /** A piece of the reply was read aloud. */
  | { readonly tipo: "li"; readonly turno: string | null; readonly texto: string }
  | { readonly tipo: "envio-falhou" }
  /** The request spoken was read to the end, nobody cutting in. */
  | { readonly tipo: "permissao-lida"; readonly id: string; readonly agora: number }
  /** What became of a spoken answer. */
  | { readonly tipo: "permissao-respondida"; readonly como: "aprovado" | "recusado" | "no-ecra" }
  /** The person started rewriting what they had said, or gave up doing it. */
  | { readonly tipo: "corrigir-comecou"; readonly agora: number }
  | { readonly tipo: "corrigir-largado"; readonly agora: number }
  /** What they meant. `depois` is how to say it when the request has already left. */
  | {
      readonly tipo: "corrigido";
      readonly texto: string;
      readonly depois: string;
      readonly agora: number;
    }
  /** The stop button: the same as saying stop. */
  | { readonly tipo: "parar-pedido" }
  | {
      readonly tipo: "tique";
      readonly agora: number;
      readonly chat: ChatDaConversa;
      /** The speaker is in use. */
      readonly vozAFalar: boolean;
      /** A piece of the reply is waiting to be read. */
      readonly porLer: boolean;
    };

export type EfeitoDaConversa =
  | { readonly tipo: "enviar"; readonly texto: string; readonly modo: "juntar" | "corrigir" }
  | { readonly tipo: "parar" }
  | { readonly tipo: "calar" }
  | {
      readonly tipo: "responder-permissao";
      readonly id: string;
      readonly decisao: "once" | "decline";
    }
  | { readonly tipo: "dizer"; readonly frase: Frase }
  /** What was heard held no words: a reply it cut goes on. */
  | { readonly tipo: "nada" };

const trabalha = (chat: ChatDaConversa) => chat.corrida?.estado === "a-trabalhar";

function responder(c: Conversa, pergunta: PerguntaSimples): Frase | null {
  if (pergunta === "horas") return { tipo: "horas" };
  if (pergunta === "repete") return c.dita;
  const { chat } = c;
  if (chat.pergunta !== null) return { tipo: "pergunta" };
  if (chat.permissao !== null) return { tipo: "permissao", pedido: chat.permissao };
  if (trabalha(chat) || chat.emFundo !== null || c.pedido?.porComecar === true)
    return {
      tipo: pergunta === "que-fazes" ? "a-fazer" : "ainda-nao",
      atividade: chat.atividade ?? chat.emFundo,
    };
  if (chat.corrida?.estado === "erro") return { tipo: "acabou-com-erro" };
  if (pergunta === "que-fazes" || chat.corrida === null) return { tipo: "nada" };
  return { tipo: chat.corrida.estado === "parado" ? "parei-antes" : "sim-feito" };
}

/**
 * Whether the sentence only says stop and can be taken at its word: "para" and "chega" may be the
 * start of something else until the person sounds done (`acabada`).
 */
export const soDizParar = (texto: string, acabada: boolean): boolean =>
  intencaoDaFala(texto) === "parar" &&
  (acabada || !PARAR_EM_DUVIDA.test(dizeres(texto).replace(ANTES, "")));

/**
 * Whether a sentence still waiting for its closing pause can be closed at once: the app answers it
 * by itself, or it only says stop, and nothing else is waiting to go with it. `acabada` is the turn
 * detector saying the person finished. A «sim» to a request never is: «sim, mas espera» must be
 * heard whole.
 */
export function podeFecharJa(c: Conversa, texto: string, acabada: boolean): boolean {
  if (c.trechos.length > 0 || !temPalavras(texto)) return false;
  if (c.permissao?.resposta && respostaAoPedido(texto) === "nao") return true;
  if (intencaoDaFala(texto) === "parar") return soDizParar(texto, acabada);
  const pergunta = perguntaSimples(texto);
  return pergunta !== null && responder(c, pergunta) !== null;
}

/** Sends what was said once every sentence has its words and the person is not mid-sentence. */
function enviarSePuder(c: Conversa, agora: number, efeitos: EfeitoDaConversa[]): Conversa {
  if (c.trechos.length === 0 || c.trechos.some((trecho) => trecho.texto === undefined)) return c;
  if (c.aCorrigir !== null) {
    if (agora - c.aCorrigir.desde < CORRECAO_NO_MAXIMO_MS) return c;
    c = { ...c, aCorrigir: null };
  }
  if (c.aFalar) {
    const desde = c.seguroDesde ?? agora;
    if (agora - desde < ESPERA_PELO_RESTO_MS) return { ...c, seguroDesde: desde };
  }
  const base = { ...c, trechos: [], seguroDesde: null };
  const ditos = c.trechos.filter((trecho) => temPalavras(trecho.texto!));
  if (ditos.length === 0) {
    efeitos.push({ tipo: "nada" });
    return base;
  }
  const texto = ditos.map((trecho) => trecho.texto!.trim()).join(" ");
  // A rewritten caption was typed, not said.
  if (!ditos.some((trecho) => trecho.reescrito)) {
    const respondida = responderAoPedido(base, texto, ditos[0]!.inicio, efeitos);
    if (respondida !== null) return respondida;
  }
  const pergunta = perguntaSimples(texto);
  const resposta = pergunta && responder(base, pergunta);
  if (resposta) return { ...base, porDizer: resposta };
  efeitos.push({
    tipo: "enviar",
    texto,
    modo: ditos.some((trecho) => trecho.corrige) ? "corrigir" : "juntar",
  });
  return depoisDeEnviar(base, agora, Math.max(...ditos.map((trecho) => trecho.fim)));
}

/**
 * The sentence as the answer to the request just spoken, or null when it is none: no request was
 * spoken, it is not a bare «yes» or «no», or it came too long after. «No» counts even while the
 * request is still being read; «yes» only once it was heard whole.
 */
function responderAoPedido(
  c: Conversa,
  texto: string,
  inicio: number,
  efeitos: EfeitoDaConversa[],
): Conversa | null {
  const { permissao } = c;
  const pedido = c.chat.permissao;
  if (!permissao?.resposta || pedido === null || pedido.id !== permissao.id) return null;
  const { ditaEm, lidaEm } = permissao.resposta;
  // Begun before the request was spoken, or long after it: it answers something else.
  if (inicio < ditaEm || (lidaEm !== null && inicio - lidaEm > RESPOSTA_AO_PEDIDO_MS)) return null;
  const dito = respostaAoPedido(texto);
  if (dito === null) return null;
  if (dito === "sim") {
    if (lidaEm === null || inicio < lidaEm)
      return { ...c, porDizer: { tipo: "permissao", pedido } };
    if (!pedido.porVoz) return { ...c, porDizer: { tipo: "no-ecra" } };
  }
  efeitos.push({
    tipo: "responder-permissao",
    id: pedido.id,
    decisao: dito === "sim" ? "once" : "decline",
  });
  return { ...c, permissao: { ...permissao, resposta: null } };
}

/** A request just left: what the chat showed then, and when to say the app is on it. */
function depoisDeEnviar(c: Conversa, agora: number, fim: number): Conversa {
  const { chat } = c;
  return {
    ...c,
    porDizer: null,
    avisoEm: agora,
    avisada: null,
    vouVerEm: fim + VOU_VER_AO_FIM_DE_MS,
    pedido: {
      turno: chat.turno,
      resposta: chat.resposta.length,
      corrida: chat.corrida?.id ?? null,
      porComecar: !trabalha(chat),
    },
  };
}

/** Stop: the voice and the work end, and the sentences up to `ate` are not sent. */
function parar(c: Conversa, ate: number, efeitos: EfeitoDaConversa[]): Conversa {
  efeitos.push({ tipo: "parar" });
  return {
    ...c,
    trechos: c.trechos.filter((trecho) => trecho.id > ate),
    seguroDesde: null,
    vouVerEm: null,
    porDizer: null,
    pedido: c.pedido && { ...c.pedido, porComecar: false },
  };
}

/** A sentence has its words: what they ask of the app, and whether the request can go. */
function comPalavras(
  c: Conversa,
  id: number,
  texto: string,
  agora: number,
  efeitos: EfeitoDaConversa[],
): Conversa {
  const intencao = temPalavras(texto) ? intencaoDaFala(texto) : "juntar";
  if (intencao === "parar") return enviarSePuder(parar(c, id, efeitos), agora, efeitos);
  if (intencao === "calar") {
    efeitos.push({ tipo: "calar" });
    const trechos = c.trechos.filter((trecho) => trecho.id !== id);
    return enviarSePuder({ ...c, trechos, porDizer: null }, agora, efeitos);
  }
  const trechos = c.trechos.map((trecho) =>
    trecho.id === id ? { ...trecho, texto, corrige: intencao === "corrigir" } : trecho,
  );
  return enviarSePuder({ ...c, trechos }, agora, efeitos);
}

function tique(
  anterior: Conversa,
  evento: Extract<EventoDaConversa, { readonly tipo: "tique" }>,
  efeitos: EfeitoDaConversa[],
): Conversa {
  const { agora, chat } = evento;
  let c: Conversa = { ...anterior, chat };
  if (chat.permissao?.id !== c.permissao?.id)
    c = {
      ...c,
      permissao: chat.permissao && {
        id: chat.permissao.id,
        vistaEm: agora,
        porDizer: "ja",
        resposta: null,
      },
      // A question about a request that is gone is not asked.
      porDizer: c.porDizer?.tipo === "permissao" ? null : c.porDizer,
    };
  const { corrida } = chat;
  if (
    c.pedido?.porComecar &&
    corrida !== null &&
    (trabalha(chat) || corrida.id !== c.pedido.corrida)
  )
    c = { ...c, pedido: { ...c.pedido, porComecar: false } };

  const respostaChegou =
    c.pedido !== null &&
    chat.resposta.length > (chat.turno === c.pedido.turno ? c.pedido.resposta : 0);
  if (respostaChegou || evento.vozAFalar || evento.porLer) c = { ...c, vouVerEm: null };

  if (corrida !== null && trabalha(chat)) c = { ...c, vista: corrida.id };
  else if (
    corrida !== null &&
    corrida.id !== c.anunciada &&
    (c.pedido !== null || corrida.id === c.vista)
  ) {
    const fim: Frase | null =
      corrida.estado === "erro"
        ? { tipo: "erro" }
        : corrida.estado === "parado"
          ? { tipo: "parei" }
          : // A reply says by itself how it went; work left running is not done.
            chat.resposta.trim() === "" &&
              chat.emFundo === null &&
              chat.pergunta === null &&
              chat.permissao === null
            ? { tipo: "feito" }
            : null;
    c = { ...c, anunciada: corrida.id, vouVerEm: null, porDizer: fim ?? c.porDizer };
  }
  if (chat.pergunta !== null && chat.pergunta !== c.perguntaDita)
    c = { ...c, perguntaDita: chat.pergunta, porDizer: { tipo: "pergunta" } };

  c = enviarSePuder(c, agora, efeitos);
  if (c.aFalar || evento.vozAFalar || evento.porLer) return c;

  const atividade = chat.atividade ?? chat.emFundo;
  let frase = c.porDizer;
  const { permissao } = c;
  if (
    frase === null &&
    chat.permissao !== null &&
    permissao?.porDizer &&
    (!trabalha(chat) ||
      (permissao.porDizer === "ja" && agora - permissao.vistaEm >= ESPERA_DO_FIM_DO_TRABALHO_MS))
  )
    frase = { tipo: "permissao", pedido: chat.permissao };
  if (frase === null && c.vouVerEm !== null && agora >= c.vouVerEm) {
    frase = { tipo: "vou-ver", variante: c.vouVer };
    c = { ...c, vouVer: (c.vouVer + 1) % VARIANTES_DE_VOU_VER };
  }
  if (
    frase === null &&
    (trabalha(chat) || chat.emFundo !== null) &&
    atividade !== null &&
    atividade !== c.avisada &&
    agora - c.avisoEm >= AVISOS_NO_MINIMO_DE_MS
  ) {
    frase = { tipo: "aviso", atividade };
    c = { ...c, avisada: atividade };
  }
  if (frase === null) return c;
  efeitos.push({ tipo: "dizer", frase });
  return {
    ...c,
    porDizer: null,
    vouVerEm: null,
    avisoEm: agora,
    permissao: depoisDeDizer(c.permissao, frase, agora),
    dita: frase.tipo === "vou-ver" ? c.dita : frase,
  };
}

/** What saying `frase` does to the wait for a permission's answer. */
function depoisDeDizer(
  permissao: Conversa["permissao"],
  frase: Frase,
  agora: number,
): Conversa["permissao"] {
  if (permissao === null) return null;
  if (frase.tipo === "permissao")
    return { ...permissao, porDizer: null, resposta: { ditaEm: agora, lidaEm: null } };
  return frase.tipo === "no-ecra" ? permissao : depoisDeOutraCoisa(permissao);
}

/** Something else was said after the request: a «yes» no longer answers it, and it is asked again. */
const depoisDeOutraCoisa = (
  permissao: NonNullable<Conversa["permissao"]>,
): NonNullable<Conversa["permissao"]> =>
  permissao.resposta === null ? permissao : { ...permissao, porDizer: "no-fim", resposta: null };

export function passoDaConversa(
  conversa: Conversa,
  evento: EventoDaConversa,
): { readonly conversa: Conversa; readonly efeitos: ReadonlyArray<EfeitoDaConversa> } {
  const efeitos: EfeitoDaConversa[] = [];
  const proxima = ((): Conversa => {
    switch (evento.tipo) {
      case "fala-comecou":
        return { ...conversa, aFalar: true };
      case "fala-largada":
        return { ...conversa, aFalar: false };
      case "fala-fechada":
        return {
          ...conversa,
          aFalar: false,
          seguroDesde: null,
          trechos: [
            ...conversa.trechos,
            {
              id: evento.trecho,
              inicio: evento.inicio,
              fim: evento.fim,
              continua: evento.continua,
            },
          ],
        };
      case "transcrito": {
        // A sentence "stop" already threw away, or one the person rewrote.
        const este = conversa.trechos.find((trecho) => trecho.id === evento.trecho);
        if (este === undefined || este.reescrito) return conversa;
        // Nothing was added to a sentence already dealt with: the sound after it was not words.
        if (
          este.continua !== undefined &&
          palavrasDitas(evento.texto).join(" ") === palavrasDitas(este.continua).join(" ")
        ) {
          efeitos.push({ tipo: "nada" });
          const trechos = conversa.trechos.filter((trecho) => trecho !== este);
          return enviarSePuder({ ...conversa, trechos }, evento.agora, efeitos);
        }
        return comPalavras(conversa, evento.trecho, evento.texto, evento.agora, efeitos);
      }
      case "corrigir-comecou":
        return {
          ...conversa,
          aCorrigir: { desde: evento.agora, ate: conversa.trechos.at(-1)?.id ?? 0 },
        };
      case "corrigir-largado":
        return enviarSePuder({ ...conversa, aCorrigir: null }, evento.agora, efeitos);
      case "corrigido": {
        const ate = conversa.aCorrigir?.ate ?? 0;
        const c: Conversa = { ...conversa, aCorrigir: null };
        const vistos = c.trechos.filter((trecho) => trecho.id <= ate);
        const ultimo = vistos.at(-1);
        // Wiped out: what had not left yet is not sent.
        if (!temPalavras(evento.texto)) {
          const trechos = c.trechos.filter((trecho) => trecho.id > ate);
          return enviarSePuder({ ...c, trechos }, evento.agora, efeitos);
        }
        // Rewritten in time: it takes the place of what the person saw.
        if (ultimo !== undefined) {
          const trechos = c.trechos.flatMap((trecho) =>
            trecho.id === ultimo.id
              ? [{ ...trecho, reescrito: true }]
              : trecho.id > ate
                ? [trecho]
                : [],
          );
          return comPalavras(
            { ...c, trechos },
            ultimo.id,
            evento.texto.trim(),
            evento.agora,
            efeitos,
          );
        }
        if (intencaoDaFala(evento.texto) === "parar") return parar(c, 0, efeitos);
        efeitos.push({ tipo: "enviar", texto: evento.depois, modo: "corrigir" });
        return depoisDeEnviar(c, evento.agora, evento.agora);
      }
      case "parar-pedido":
        return parar({ ...conversa, aCorrigir: null }, Number.POSITIVE_INFINITY, efeitos);
      case "li": {
        const { dita } = conversa;
        const antes = dita?.tipo === "resposta" && dita.turno === evento.turno ? dita.texto : "";
        return {
          ...conversa,
          permissao: conversa.permissao && depoisDeOutraCoisa(conversa.permissao),
          dita: { tipo: "resposta", turno: evento.turno, texto: antes + evento.texto },
        };
      }
      case "permissao-lida": {
        const { permissao } = conversa;
        if (permissao?.id !== evento.id || permissao.resposta === null) return conversa;
        const resposta = { ...permissao.resposta, lidaEm: evento.agora };
        return { ...conversa, permissao: { ...permissao, resposta } };
      }
      case "permissao-respondida":
        return { ...conversa, porDizer: { tipo: evento.como } };
      case "envio-falhou":
        return {
          ...conversa,
          vouVerEm: null,
          pedido: conversa.pedido && { ...conversa.pedido, porComecar: false },
        };
      case "tique":
        return tique(conversa, evento, efeitos);
    }
  })();
  return { conversa: proxima, efeitos };
}
