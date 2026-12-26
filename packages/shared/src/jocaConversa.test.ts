import { describe, expect, it } from "vite-plus/test";

import {
  atividadeDoAgente,
  type ChatDaConversa,
  type Conversa,
  CORRECAO_NO_MAXIMO_MS,
  conversaNova,
  type EfeitoDaConversa,
  ESPERA_DO_FIM_DO_TRABALHO_MS,
  ESPERA_PELO_RESTO_MS,
  type EventoDaConversa,
  intencaoDaFala,
  passoDaConversa,
  perguntaSimples,
  podeFecharJa,
  RESPOSTA_AO_PEDIDO_MS,
} from "./jocaConversa.ts";

const parado: ChatDaConversa = {
  corrida: null,
  atividade: null,
  emFundo: null,
  pergunta: null,
  permissao: null,
  turno: null,
  resposta: "",
};
const aTrabalhar: ChatDaConversa = {
  ...parado,
  corrida: { id: "r1", estado: "a-trabalhar" },
  atividade: "comandos",
  turno: "t1",
};
const acabou = (estado: "bem" | "erro" | "parado", resposta = ""): ChatDaConversa => ({
  ...aTrabalhar,
  corrida: { id: "r1", estado },
  atividade: null,
  resposta,
});

/** A conversation driven by hand; `efeitos` returns what the last steps asked for. */
function conversa(inicial: ChatDaConversa = parado) {
  let estado: Conversa = conversaNova(0, inicial);
  let chat = inicial;
  let pedidos: EfeitoDaConversa[] = [];
  let trecho = 0;
  const passo = (evento: EventoDaConversa) => {
    const resultado = passoDaConversa(estado, evento);
    estado = resultado.conversa;
    pedidos.push(...resultado.efeitos);
  };
  const c = {
    tique(agora: number, proximo = chat, canal: { voz?: boolean; porLer?: boolean } = {}) {
      chat = proximo;
      passo({
        tipo: "tique",
        agora,
        chat,
        vozAFalar: canal.voz ?? false,
        porLer: canal.porLer ?? false,
      });
    },
    comeca: () => passo({ tipo: "fala-comecou" }),
    fecha(fim = 0, continua?: string, inicio = fim) {
      passo({ tipo: "fala-fechada", trecho: ++trecho, inicio, fim, continua });
      return trecho;
    },
    transcrito: (id: number, texto: string, agora = 0) =>
      passo({ tipo: "transcrito", trecho: id, texto, agora }),
    diz(texto: string, agora = 0) {
      c.comeca();
      c.transcrito(c.fecha(agora), texto, agora);
    },
    podeFechar: (texto: string, acabada = false) => podeFecharJa(estado, texto, acabada),
    li: (texto: string) => passo({ tipo: "li", turno: chat.turno, texto }),
    lida: (id: string, agora: number) => passo({ tipo: "permissao-lida", id, agora }),
    falhou: () => passo({ tipo: "envio-falhou" }),
    efeitos() {
      const saida = pedidos;
      pedidos = [];
      return saida;
    },
  };
  return c;
}

const enviar = (texto: string, modo: "juntar" | "corrigir" = "juntar") => ({
  tipo: "enviar",
  texto,
  modo,
});

describe("no word is lost", () => {
  it("joins what is said while the sentence before is transcribed, in the order said", () => {
    const c = conversa();
    c.comeca();
    const primeiro = c.fecha();
    c.comeca();
    c.transcrito(primeiro, "Marca a reunião para sexta");
    expect(c.efeitos()).toEqual([]);
    const segundo = c.fecha();
    c.transcrito(segundo, "e convida a equipa.");
    expect(c.efeitos()).toEqual([enviar("Marca a reunião para sexta e convida a equipa.")]);
  });

  it("keeps the order when the second transcript arrives first", () => {
    const c = conversa();
    const [primeiro, segundo] = [c.fecha(), c.fecha()];
    c.transcrito(segundo, "Depois isto.");
    expect(c.efeitos()).toEqual([]);
    c.transcrito(primeiro, "Primeiro isto.");
    expect(c.efeitos()).toEqual([enviar("Primeiro isto. Depois isto.")]);
  });

  it("does not let noise that never ends hold a finished sentence", () => {
    const c = conversa();
    const primeiro = c.fecha();
    c.comeca();
    c.transcrito(primeiro, "Abre o relatório.", 0);
    c.tique(ESPERA_PELO_RESTO_MS - 1);
    expect(c.efeitos()).toEqual([]);
    c.tique(ESPERA_PELO_RESTO_MS);
    expect(c.efeitos()).toEqual([enviar("Abre o relatório.")]);
  });

  it("sends each sentence once, and nothing for a cough", () => {
    const c = conversa();
    c.diz("Hum-hum.");
    expect(c.efeitos()).toEqual([{ tipo: "nada" }]);
    c.diz("Abre o relatório.");
    c.tique(10);
    c.tique(20);
    expect(c.efeitos()).toEqual([enviar("Abre o relatório.")]);
    c.transcrito(2, "Abre o relatório.");
    expect(c.efeitos()).toEqual([]);
  });
});

describe("stop, correct, add", () => {
  it("stops on a sentence that only says stop", () => {
    for (const frase of [
      "Pára.",
      "Para!",
      "Não, pára.",
      "Pára já, por favor.",
      "Pára, pára.",
      "Cancela isso.",
      "Para com isso.",
      "Olha, podes parar.",
      "Esquece.",
      "Stop.",
    ])
      expect(intencaoDaFala(frase), frase).toBe("parar");
  });

  it("never cancels when the word has another sense or is in doubt", () => {
    for (const frase of [
      "Diz-lhe que pare às cinco.",
      "Diz-lhe que pare.",
      "Para amanhã.",
      "Para já.",
      "Para isso.",
      "Para o Rui.",
      "Pára a música do site.",
      "Cancela a reunião de sexta.",
      "Chega o João às três.",
      "Deixa estar.",
    ])
      expect(intencaoDaFala(frase), frase).toBe("juntar");
  });

  it("only quietens the voice on shut up", () => {
    for (const frase of ["Cala-te.", "Pára de falar.", "Não leias mais.", "Silêncio."])
      expect(intencaoDaFala(frase), frase).toBe("calar");
    const c = conversa(aTrabalhar);
    c.diz("Cala-te.");
    expect(c.efeitos()).toEqual([{ tipo: "calar" }]);
  });

  it("sends a correction as said, marked so it enters the turn", () => {
    const c = conversa(aTrabalhar);
    c.diz("Não, eu queria dizer às seis.");
    expect(c.efeitos()).toEqual([enviar("Não, eu queria dizer às seis.", "corrigir")]);
    c.diz("E avisa a Ana.");
    expect(c.efeitos()).toEqual([enviar("E avisa a Ana.")]);
  });

  it("stops the work and drops the request not sent yet, keeping what is said after", () => {
    const c = conversa(aTrabalhar);
    const [pedido, parar, depois] = [c.fecha(), c.fecha(), c.fecha()];
    c.transcrito(parar, "Pára.");
    expect(c.efeitos()).toEqual([{ tipo: "parar" }]);
    c.transcrito(pedido, "Apaga o ficheiro antigo.");
    c.transcrito(depois, "Faz antes uma cópia.");
    expect(c.efeitos()).toEqual([enviar("Faz antes uma cópia.")]);
  });
});

describe("simple questions", () => {
  it("answers only what the app knows, and only when nothing else was asked", () => {
    expect(perguntaSimples("Que horas são?")).toBe("horas");
    expect(perguntaSimples("Olha, o que é que estás a fazer?")).toBe("que-fazes");
    expect(perguntaSimples("Já acabaste?")).toBe("acabaste");
    expect(perguntaSimples("Repete, por favor.")).toBe("repete");
    for (const frase of [
      "Que horas são em Tóquio?",
      "Já acabaste? Então envia.",
      "Vê o que estás a fazer mal.",
    ])
      expect(perguntaSimples(frase), frase).toBeNull();
  });

  it("says from the real state whether the work is done", () => {
    const resposta = (chat: ChatDaConversa) => {
      const c = conversa(chat);
      c.diz("Já acabaste?");
      c.tique(1, chat);
      return c.efeitos().flatMap((e) => (e.tipo === "dizer" ? [e.frase.tipo] : [e.tipo]));
    };
    expect(resposta(aTrabalhar)).toEqual(["ainda-nao"]);
    expect(resposta(acabou("bem", "Feito."))).toEqual(["sim-feito"]);
    expect(resposta(acabou("erro"))).toEqual(["acabou-com-erro"]);
    expect(resposta(acabou("parado"))).toEqual(["parei-antes"]);
    expect(resposta({ ...acabou("bem"), emFundo: "agente" })).toEqual(["ainda-nao"]);
    expect(resposta({ ...aTrabalhar, pergunta: "q1" })).toEqual(["pergunta"]);
    expect(resposta(parado)).toEqual(["nada"]);
  });

  it("does not call a request done before its work has started", () => {
    const antes = acabou("bem", "Tudo certo.");
    const c = conversa(antes);
    c.diz("Envia o relatório.", 0);
    c.diz("Já acabaste?", 100);
    c.tique(200, antes);
    expect(c.efeitos().at(-1)).toMatchObject({ frase: { tipo: "ainda-nao" } });
  });

  it("repeats the last thing said, and asks the agent when there is none", () => {
    const c = conversa({ ...aTrabalhar, turno: "t1" });
    c.diz("Repete.");
    expect(c.efeitos()).toEqual([enviar("Repete.")]);
    c.li("São três. ");
    c.li("A primeira é esta.");
    c.diz("Repete.");
    c.tique(5);
    expect(c.efeitos()).toEqual([
      {
        tipo: "dizer",
        frase: { tipo: "resposta", turno: "t1", texto: "São três. A primeira é esta." },
      },
    ]);
  });
});

describe("answering without waiting for the pause", () => {
  it("closes at once only on a sentence the app answers or a plain stop", () => {
    const c = conversa(aTrabalhar);
    for (const frase of ["Que horas são?", "Já acabaste?", "O que estás a fazer?", "Pára.", "Stop"])
      expect(c.podeFechar(frase), frase).toBe(true);
    for (const frase of [
      "Que horas são em Tóquio?",
      "Vê o ficheiro.",
      "Diz-lhe que pare às cinco.",
      "Hum.",
    ])
      expect(c.podeFechar(frase, true), frase).toBe(false);
    // Nothing to repeat yet: it goes to the agent, so the sentence waits like any other.
    expect(c.podeFechar("Repete.", true)).toBe(false);
    c.li("São três.");
    expect(c.podeFechar("Repete.")).toBe(true);
  });

  it("waits to hear that it is over before taking a word with another sense as stop", () => {
    const c = conversa(aTrabalhar);
    for (const frase of ["Para", "Chega", "Não, para tudo", "Para com isso"]) {
      expect(c.podeFechar(frase), frase).toBe(false);
      expect(c.podeFechar(frase, true), frase).toBe(true);
    }
  });

  it("does not jump a sentence still being written out", () => {
    const c = conversa(aTrabalhar);
    c.comeca();
    c.fecha();
    expect(c.podeFechar("Já acabaste?", true)).toBe(false);
  });

  it("takes a sentence that went on as a whole, and drops one that gained no words", () => {
    const c = conversa(aTrabalhar);
    c.comeca();
    c.transcrito(c.fecha(0, "Que horas são?"), "Que horas são em Tóquio?");
    expect(c.efeitos()).toEqual([enviar("Que horas são em Tóquio?")]);

    const d = conversa(aTrabalhar);
    d.comeca();
    d.transcrito(d.fecha(0, "Que horas são?"), "Que horas são? Hum.");
    d.tique(1);
    expect(d.efeitos()).toEqual([{ tipo: "nada" }]);
  });
});

describe("saying it is on it", () => {
  const vouVer = (variante: number) => ({ tipo: "dizer", frase: { tipo: "vou-ver", variante } });

  it("speaks after a second without a reply, never the same words twice in a row", () => {
    const c = conversa();
    c.diz("Vê o email.", 0);
    c.efeitos();
    c.tique(999);
    expect(c.efeitos()).toEqual([]);
    c.tique(1_000);
    c.tique(1_100);
    expect(c.efeitos()).toEqual([vouVer(0)]);
    c.diz("E o calendário.", 2_000);
    c.efeitos();
    c.tique(3_000);
    expect(c.efeitos()).toEqual([vouVer(1)]);
  });

  it("stays quiet when the reply is already coming, and waits while the person talks", () => {
    const c = conversa(aTrabalhar);
    c.diz("Vê o email.", 0);
    c.efeitos();
    c.tique(500, { ...aTrabalhar, turno: "t2", resposta: "Já vi" });
    c.tique(1_500);
    expect(c.efeitos()).toEqual([]);

    const d = conversa();
    d.diz("Vê o email.", 0);
    d.efeitos();
    d.comeca();
    d.tique(1_500);
    expect(d.efeitos()).toEqual([]);
  });

  it("counts the second from when the person stopped, not from when the sentence closed", () => {
    const c = conversa();
    c.comeca();
    // Stopped at 1 s, closed 1.4 s later: the second is already over.
    c.transcrito(c.fecha(1_000), "Vê o email.", 2_400);
    c.efeitos();
    c.tique(2_400);
    expect(c.efeitos()).toEqual([vouVer(0)]);
  });

  it("says nothing when the send failed", () => {
    const c = conversa();
    c.diz("Vê o email.", 0);
    c.efeitos();
    c.falhou();
    c.tique(2_000);
    expect(c.efeitos()).toEqual([]);
  });
});

describe("notices about the work", () => {
  const aviso = (atividade: string) => ({
    tipo: "dizer",
    frase: { tipo: "aviso", atividade },
  });

  it("speaks at most every 20 s, only the newest step, and only when it changed", () => {
    const c = conversa(aTrabalhar);
    c.tique(19_999);
    expect(c.efeitos()).toEqual([]);
    c.tique(20_000);
    expect(c.efeitos()).toEqual([aviso("comandos")]);
    c.tique(30_000, { ...aTrabalhar, atividade: "internet" });
    c.tique(39_000, { ...aTrabalhar, atividade: "alterar-ficheiros" });
    expect(c.efeitos()).toEqual([]);
    c.tique(40_000);
    expect(c.efeitos()).toEqual([aviso("alterar-ficheiros")]);
    c.tique(90_000);
    expect(c.efeitos()).toEqual([]);
  });

  it("never talks over the person or the reply", () => {
    const c = conversa(aTrabalhar);
    c.comeca();
    c.tique(20_000);
    c.transcrito(c.fecha(), "Hum.");
    c.tique(21_000, aTrabalhar, { voz: true });
    c.tique(22_000, aTrabalhar, { porLer: true });
    expect(c.efeitos()).toEqual([{ tipo: "nada" }]);
    c.tique(23_000);
    expect(c.efeitos()).toEqual([aviso("comandos")]);
  });

  const fim = (chat: ChatDaConversa) => {
    const c = conversa(aTrabalhar);
    c.tique(1);
    c.tique(2, chat);
    c.tique(3, chat);
    return c.efeitos();
  };
  const dizer = (tipo: string) => [{ tipo: "dizer", frase: { tipo } }];

  it("says done only for a turn that ended well with nothing else to say", () => {
    expect(fim(acabou("bem"))).toEqual(dizer("feito"));
    expect(fim(acabou("bem", "Enviei o relatório."))).toEqual([]);
    expect(fim({ ...acabou("bem"), emFundo: "agente" })).toEqual([]);
    expect(fim(acabou("erro", "Ia enviar."))).toEqual(dizer("erro"));
    expect(fim(acabou("parado"))).toEqual(dizer("parei"));
    expect(fim({ ...aTrabalhar, pergunta: "q1" })).toEqual(dizer("pergunta"));
  });

  it("holds an error until the voice is free, and tells a failure it never saw working", () => {
    const c = conversa();
    c.diz("Envia isso ao Rui.", 0);
    c.efeitos();
    c.tique(100, acabou("erro"), { voz: true });
    expect(c.efeitos()).toEqual([]);
    c.tique(5_000);
    expect(c.efeitos()).toEqual(dizer("erro"));
  });

  it("says nothing about work that had ended before the conversation", () => {
    const c = conversa(acabou("erro"));
    c.tique(100);
    expect(c.efeitos()).toEqual([]);
  });
});

describe("atividadeDoAgente", () => {
  const item = (type: string, status = "running", extra = {}) => ({ type, status, ...extra });

  it("takes the newest step still running in this turn", () => {
    expect(
      atividadeDoAgente([
        item("command_execution", "completed"),
        item("dynamic_tool", "running", { toolName: "Read" }),
        item("reasoning", "completed"),
      ]),
    ).toEqual({ atividade: "ler", emFundo: null });
  });

  it("keeps the agent left working by an earlier turn", () => {
    expect(
      atividadeDoAgente([
        item("subagent"),
        item("user_message", "completed", { createdBy: "user" }),
      ]),
    ).toEqual({ atividade: null, emFundo: "agente" });
  });
});

describe("rewriting what was said", () => {
  // Said and written out while the person is still talking, so it has not left.
  const porEnviar = () => {
    let estado = conversaNova(0, parado);
    const efeitos: EfeitoDaConversa[] = [];
    const passo = (evento: EventoDaConversa) => {
      const resultado = passoDaConversa(estado, evento);
      estado = resultado.conversa;
      efeitos.push(...resultado.efeitos);
    };
    passo({ tipo: "fala-fechada", trecho: 1, inicio: 0, fim: 0 });
    passo({ tipo: "fala-comecou" });
    passo({ tipo: "transcrito", trecho: 1, texto: "Apaga a pasta", agora: 100 });
    const chat = parado;
    const tique = (agora: number) =>
      passo({ tipo: "tique", agora, chat, vozAFalar: false, porLer: false });
    return { passo, tique, efeitos };
  };
  const corrigido = (texto: string, agora: number) =>
    ({ tipo: "corrigido", texto, depois: `Não, eu queria dizer: ${texto}`, agora }) as const;

  it("holds the request while it is rewritten and sends only the new words", () => {
    const c = porEnviar();
    c.passo({ tipo: "corrigir-comecou", agora: 200 });
    c.passo({ tipo: "fala-largada" });
    c.tique(20_000);
    expect(c.efeitos).toEqual([]);
    c.passo(corrigido("Arquiva a pasta", 21_000));
    expect(c.efeitos).toEqual([enviar("Arquiva a pasta")]);
  });

  it("sends what had been said when the rewrite is given up or left open", () => {
    const desistiu = porEnviar();
    desistiu.passo({ tipo: "corrigir-comecou", agora: 200 });
    desistiu.passo({ tipo: "fala-largada" });
    desistiu.passo({ tipo: "corrigir-largado", agora: 300 });
    expect(desistiu.efeitos).toEqual([enviar("Apaga a pasta")]);

    const esquecido = porEnviar();
    esquecido.passo({ tipo: "corrigir-comecou", agora: 200 });
    esquecido.passo({ tipo: "fala-largada" });
    esquecido.tique(CORRECAO_NO_MAXIMO_MS);
    expect(esquecido.efeitos).toEqual([]);
    esquecido.tique(200 + CORRECAO_NO_MAXIMO_MS);
    // It also says it is on it, this long after.
    expect(esquecido.efeitos[0]).toEqual(enviar("Apaga a pasta"));
  });

  it("says it as a correction once the request has left", () => {
    const c = porEnviar();
    c.passo({ tipo: "fala-largada" });
    c.tique(200);
    c.passo({ tipo: "corrigir-comecou", agora: 300 });
    c.passo(corrigido("Arquiva a pasta", 400));
    expect(c.efeitos).toEqual([
      enviar("Apaga a pasta"),
      enviar("Não, eu queria dizer: Arquiva a pasta", "corrigir"),
    ]);
  });

  it("stops from the button and drops what was not sent", () => {
    const c = porEnviar();
    c.passo({ tipo: "parar-pedido" });
    c.passo({ tipo: "fala-largada" });
    c.tique(20_000);
    expect(c.efeitos).toEqual([{ tipo: "parar" }]);
  });
});

describe("a permission is answered by voice", () => {
  const pedido = (id: string, porVoz = true) => ({
    id,
    porVoz,
    quem: "Bia",
    acao: "send messages",
    detalhe: "Para: ana@exemplo.pt.",
  });
  const comPedido: ChatDaConversa = { ...parado, permissao: pedido("p1") };
  const perguntar = (id = "p1") => ({
    tipo: "dizer",
    frase: { tipo: "permissao", pedido: expect.objectContaining({ id }) },
  });
  const aprovar = (decisao: "once" | "decline", id = "p1") => ({
    tipo: "responder-permissao",
    id,
    decisao,
  });
  /** A conversation where the request was spoken and, unless told not, read whole at 1 000. */
  const comPergunta = (chat = comPedido, lida = true) => {
    const c = conversa(chat);
    c.tique(0);
    expect(c.efeitos()).toEqual([perguntar()]);
    if (lida) c.lida("p1", 1_000);
    return c;
  };
  const dizDepois = (c: ReturnType<typeof conversa>, texto: string, inicio = 2_000) => {
    c.comeca();
    c.transcrito(c.fecha(inicio, undefined, inicio), texto, inicio);
  };

  it("takes a clear «sim» said after the request, and «não»", () => {
    for (const texto of ["Sim.", "Sim, podes.", "Hum, sim.", "Sim, sim.", "Aprovo."]) {
      const c = comPergunta();
      dizDepois(c, texto);
      expect(c.efeitos(), texto).toEqual([aprovar("once")]);
    }
    for (const texto of ["Não.", "Não, obrigado.", "Nem pensar."]) {
      const c = comPergunta();
      dizDepois(c, texto);
      expect(c.efeitos(), texto).toEqual([aprovar("decline")]);
    }
  });

  it("takes doubt, noise and a long sentence with «sim» in it as no answer", () => {
    for (const texto of [
      "Sim, mas primeiro mostra-me o ficheiro.",
      "Acho que sim.",
      "Não sei.",
      "Ok.",
      "Talvez.",
    ]) {
      const c = comPergunta();
      dizDepois(c, texto);
      expect(c.efeitos(), texto).toEqual([enviar(texto)]);
    }
    const c = comPergunta();
    c.diz("Hum-hum.");
    expect(c.efeitos()).toEqual([{ tipo: "nada" }]);
  });

  it("does not take a «sim» begun before the request was read whole, and asks again", () => {
    const antes = comPergunta();
    dizDepois(antes, "Sim.", 500);
    antes.tique(3_000);
    expect(antes.efeitos()).toEqual([perguntar()]);

    const cortada = comPergunta(comPedido, false);
    dizDepois(cortada, "Sim.");
    cortada.tique(3_000);
    expect(cortada.efeitos()).toEqual([perguntar()]);

    const recusada = comPergunta(comPedido, false);
    dizDepois(recusada, "Não.");
    expect(recusada.efeitos()).toEqual([aprovar("decline")]);
  });

  it("closes a «não» at once, and a «sim» only once the whole sentence is in", () => {
    const c = comPergunta();
    expect(c.podeFechar("Não.")).toBe(true);
    expect(c.podeFechar("Sim.")).toBe(false);
    // Not even when the turn detector thinks the person finished.
    expect(c.podeFechar("Sim.", true)).toBe(false);
  });

  it("never approves by voice what is confirmed on screen", () => {
    const c = comPergunta({ ...parado, permissao: pedido("p1", false) });
    dizDepois(c, "Sim.");
    c.tique(3_000);
    expect(c.efeitos()).toEqual([{ tipo: "dizer", frase: { tipo: "no-ecra" } }]);
    dizDepois(c, "Não.", 4_000);
    expect(c.efeitos()).toEqual([aprovar("decline")]);
  });

  it("does not give a «sim» to a request that took the place of the one spoken", () => {
    const c = comPergunta();
    c.comeca();
    const trecho = c.fecha(2_000, undefined, 2_000);
    c.tique(2_100, { ...parado, permissao: pedido("p2") });
    c.transcrito(trecho, "Sim.", 2_200);
    // The new one is spoken, and what was said before it approves nothing.
    expect(c.efeitos()).toEqual([perguntar("p2"), enviar("Sim.")]);
  });

  it("no longer takes a «sim» after reading something else, and asks again at the end", () => {
    const c = comPergunta();
    c.li("Entretanto, li o ficheiro.");
    dizDepois(c, "Sim.");
    expect(c.efeitos()).toEqual([enviar("Sim.")]);
    c.tique(3_000);
    expect(c.efeitos()).toContainEqual(perguntar());
  });

  it("forgets a «sim» said long after", () => {
    const c = comPergunta();
    dizDepois(c, "Sim.", 1_000 + RESPOSTA_AO_PEDIDO_MS + 1);
    expect(c.efeitos()).toEqual([enviar("Sim.")]);
  });

  it("waits for the work to end, and not for ever", () => {
    const aMeio: ChatDaConversa = { ...aTrabalhar, permissao: pedido("p1") };
    const c = conversa(aMeio);
    c.tique(0);
    c.tique(ESPERA_DO_FIM_DO_TRABALHO_MS - 1);
    expect(c.efeitos()).toEqual([]);
    c.tique(ESPERA_DO_FIM_DO_TRABALHO_MS);
    expect(c.efeitos()).toEqual([perguntar()]);
  });

  it("does not say «done» while a request waits", () => {
    const c = conversa(aTrabalhar);
    c.tique(0);
    c.tique(1_000, { ...acabou("bem"), permissao: pedido("p1") });
    expect(c.efeitos()).toEqual([perguntar()]);
  });
});
