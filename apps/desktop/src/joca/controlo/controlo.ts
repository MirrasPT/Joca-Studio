// O controlo do computador no processo principal: «Parar», a pausa quando o dono mexe, a linha na
// janela pequena e o que aparece por cima do ecrã. Tudo o que o dono manda fica num ficheiro que o servidor lê antes de cada ação,
// por isso vale mesmo com o servidor bloqueado. Só a app o escreve: o que está em memória manda,
// mesmo quando o disco recusa. Sem Electron, para se testar.
import {
  JOCA_CONTROL_MOUSE_MS,
  jocaControlAsksTogether,
  jocaControlMode,
  type JocaControlDesktopPedido,
  type JocaControlDesktopResposta,
  type JocaControlMark,
  type JocaControlMonitor,
  type JocaControlMouseStep,
  type JocaControlOwner,
  type JocaControlPoint,
  type JocaControlRect,
  type JocaControlSession,
  type JocaOverlayButton,
  type JocaOverlaySession,
} from "@t3tools/contracts";

import type { Arrumador, Lugar } from "./arrumar.ts";
import type { Desenho } from "./desenho.ts";

export const SEM_ORDENS: JocaControlOwner = { stops: 0, stopped: false, paused: false, modes: {} };

/** Quanto tempo sem o dono tocar na janela antes de o agente continuar. */
export const DESCANSO_MS = 3_000;
const INTERVALO_MS = 150;
/** De quanto em quanto tempo se volta a tentar gravar uma ordem que o disco recusou. */
const REPETIR_ESCRITA_MS = 500;
/** Quanto tempo o rato tem de estar quieto antes de passar para o agente. */
export const QUIETO_MS = 800;
/** Quanto tempo os desenhos ficam depois de o agente acabar de responder. */
export const FICAM_MS = 60_000;
/** O máximo que uma frase por chegar segura o agente, para uma página que morra não o prender. */
export const SEGURA_MS = 20_000;

/** Uns desenhos e a janela onde foram feitos, com o sítio em que ela estava. */
interface Desenhado {
  readonly marks?: ReadonlyArray<JocaControlMark> | undefined;
  readonly bounds?: JocaControlRect | undefined;
  readonly windowId?: number | undefined;
  readonly lugar?: string | null | undefined;
}
/** O que um chat mostra enquanto responde. */
interface Risco extends Desenhado {
  readonly cursor?: JocaControlPoint | undefined;
  readonly asked?: boolean | undefined;
}
/** O que ficou depois da resposta, na linha da janela pequena que o limpa. */
interface Ficou extends Desenhado {
  readonly nome: string;
  readonly linha: string;
  readonly acaba: number;
}

/** Onde estava uma janela, e onde o agente a deixou. */
interface Guardada {
  readonly antes: Lugar;
  /** Onde se lia quando o agente a mandou sair de minimizada ou maximizada. */
  readonly de: string | null | undefined;
  depois?: string | null | undefined;
}

/** As janelas que um chat mexeu, com o sítio de onde vieram: a pessoa pode repô-las uma vez. */
interface Arrumado {
  readonly nome: string;
  readonly linha: string;
  readonly janelas: Map<number, Guardada>;
}

const doDesenho = ({ marks = [], bounds }: Desenhado) => ({
  marks,
  ...(marks.length === 0 || bounds === undefined ? {} : { bounds }),
});

export interface Dependencias {
  /** Regista o atalho de parar; `registado: false` quando outro programa tem as teclas. */
  readonly registarParar: () => Promise<{ readonly registado: boolean; readonly rotulo: string }>;
  readonly largarParar: () => void;
  readonly ler: (ficheiro: string) => JocaControlOwner;
  /** Lança quando o disco recusa. */
  readonly escrever: (ficheiro: string, dono: JocaControlOwner) => void;
  /** Os processos desta app: nenhum agente mexe neles nem os lê. */
  readonly pids: () => ReadonlyArray<number>;
  /** Mata o serviço que mexe no rato e no teclado. `false`: não se sabe se ele saiu. */
  readonly matarDriver: () => Promise<boolean>;
  readonly mostrar: (sessao: JocaOverlaySession) => void;
  /** O cursor e os desenhos por cima do ecrã; a lista vazia apaga tudo. */
  readonly riscar: (desenhos: ReadonlyArray<Desenho>) => void;
  /**
   * Onde a janela está, para saber se mudou; `null` fechada ou minimizada, `undefined` onde não se
   * consegue saber.
   */
  readonly lugarDaJanela: (janela: number) => string | null | undefined;
  /** `undefined` onde não se consegue repor uma janela: aí não se arrumam. */
  readonly arrumador: Arrumador | undefined;
  /** A área livre de cada monitor, nas coordenadas do Cua Driver. */
  readonly monitores: () => ReadonlyArray<JocaControlMonitor>;
  /** Abre na página a conversa por voz com o chat que está a usar o computador. */
  readonly falar: (threadId: string) => void;
  /** Com o rato emprestado, os botões da app não apanham cliques. */
  readonly passarCliques: (passam: boolean) => void;
  /** Se o rato ou o teclado do dono tocaram numa destas janelas desde a última pergunta. */
  readonly donoNaJanela: (janelas: ReadonlyArray<number>) => boolean;
  /** Muda a cada toque no rato ou no teclado; `undefined` onde não se consegue saber. */
  readonly ultimoToque: () => number | undefined;
  /** Hora certa em ms, para o servidor ler o fim do empréstimo. */
  readonly hora: () => number;
  readonly repetir: (fn: () => void, ms: number) => () => void;
  readonly agora: () => number;
  readonly portugues: () => boolean;
}

export interface Controlo {
  /** Ao abrir a app: pausas e modos da vez anterior acabam, e um «Parado» volta a ver-se. */
  readonly arrancar: () => void;
  readonly receber: (pedido: JocaControlDesktopPedido) => Promise<JocaControlDesktopResposta>;
  readonly parar: () => void;
  /** «Travar tudo»: só há o que parar quando alguém está a usar o computador. */
  readonly pararSeHouver: () => void;
  readonly retomar: () => void;
  readonly parado: () => boolean;
  /**
   * O que a conversa por voz ouviu: «pára» faz o mesmo que o botão; `hold` segura a próxima ação
   * até a frase chegar ao agente, e `release` larga-a. Responde se um agente tem o computador.
   */
  readonly porVoz: (ouvido: "stop" | "hold" | "release") => boolean;
  /** O dono escolheu outras teclas: sem ninguém a usar o computador, não ficam presas. */
  readonly atalhoMudou: () => void;
  /** O servidor que pediu os desenhos deixou de estar ligado. */
  readonly semServidor: () => void;
  /** A app está a fechar. */
  readonly fechar: () => void;
  /** Um botão da linha da janela pequena. */
  readonly carregar: (linha: string, acao: string) => void;
}

const PARADO = "control:stopped";
const ATALHO = "control:shortcut";
const linhaDe = (sessionId: string) => `control:${sessionId}`;

const botao = (
  action: string,
  label: string,
  tone: JocaOverlayButton["tone"] = "plain",
): JocaOverlayButton => ({ action, label, tone });

export function criarControlo(deps: Dependencias, ficheiroPorOmissao: string): Controlo {
  let ficheiro = ficheiroPorOmissao;
  let dono = deps.ler(ficheiro);
  /** O ficheiro já tem o que está em memória pelo menos uma vez. */
  let gravado = false;
  let pararDeInsistir: (() => void) | undefined;
  let sessoes: ReadonlyArray<JocaControlSession> = [];
  let recusado: string | null = null;
  let revisao = 0;
  let tocadoEm: number | undefined;
  /** Até quando uma frase ouvida e ainda por chegar segura o agente. */
  let ouveAte = 0;
  /** Porque está em pausa: o dono na janela, ou uma frase dele a caminho. */
  let pausa: "mexe" | "ouve" | null = null;
  let pararDeVigiar: (() => void) | undefined;
  let fila: Promise<unknown> = Promise.resolve();
  const abertas = new Set<string>();

  const porGravar = () => pararDeInsistir !== undefined;
  /** Por chat, o que ele está a mostrar. Sai com «Parar», a pausa e o fim do controlo. */
  const riscos = new Map<string, Risco>();
  /** Por chat, os desenhos que ficaram depois da resposta. */
  const ficam = new Map<string, Ficou>();
  /** Por chat. Sobrevive ao «Parar»: é então que a pessoa mais quer repor. */
  const arrumadas = new Map<string, Arrumado>();
  let pararDeOlhar: (() => void) | undefined;
  /** A pessoa mandou cortar a ação a meio e o serviço pode não ter saído. */
  let naoCortou = false;
  let cortesAte = 0;
  /** O último «Em conjunto» ou «À parte» que o disco recusou. */
  let escolhaPerdida = false;
  let noEcra = "[]";

  const apagarTudo = () => {
    riscos.clear();
    ficam.clear();
  };

  /** Só os desenhos: o cursor de quem ainda responde continua. */
  const semDesenhos = (threadId: string) => {
    ficam.delete(threadId);
    const cursor = riscos.get(threadId)?.cursor;
    if (cursor === undefined) riscos.delete(threadId);
    else riscos.set(threadId, { cursor });
  };

  const emConjunto = (sessao: JocaControlSession) => jocaControlMode(dono, sessao) === "together";

  /** A corrida acabou: o cursor sai e fica o que a pessoa já via. */
  const deixarFicar = (threadId: string) => {
    const risco = riscos.get(threadId);
    const sessao = sessoes.find((s) => s.threadId === threadId);
    riscos.delete(threadId);
    if (risco?.marks === undefined || risco.marks.length === 0) return;
    if (sessao === undefined || (!emConjunto(sessao) && risco.asked !== true)) return;
    const { marks, bounds, windowId, lugar } = risco;
    ficam.set(threadId, {
      marks,
      bounds,
      windowId,
      lugar,
      nome: sessao.name,
      linha: linhaDe(sessao.sessionId),
      acaba: deps.agora() + FICAM_MS,
    });
  };

  const mexeu = ({ windowId, lugar }: Desenhado) => {
    if (windowId === undefined) return false;
    const agora = deps.lugarDaJanela(windowId);
    return agora === null || (agora !== undefined && agora !== lugar);
  };

  // Desenhos de uma janela que fechou ou mudou apontam para o sítio errado.
  const olhar = () => {
    let mudou = false;
    for (const [threadId, risco] of riscos) {
      if ((risco.marks?.length ?? 0) === 0 || !mexeu(risco)) continue;
      semDesenhos(threadId);
      mudou = true;
    }
    for (const [threadId, ficou] of ficam) {
      if (deps.agora() < ficou.acaba && !mexeu(ficou)) continue;
      ficam.delete(threadId);
      mudou = true;
    }
    // Só se repõe o que existe e continua onde o agente o deixou.
    for (const [threadId, { janelas }] of arrumadas) {
      const fora = dono.stopped || !sessoes.some((sessao) => sessao.threadId === threadId);
      for (const [windowId, janela] of janelas) {
        if (fora) anotar(windowId, janela);
        if (deps.arrumador?.existe(janela.antes) === false || !porRepor(windowId, janela)) {
          janelas.delete(windowId);
        }
      }
      if (janelas.size > 0) continue;
      arrumadas.delete(threadId);
      mudou = true;
    }
    if (mudou) desenhar();
  };

  /** Ainda onde o agente a deixou. Sem nada anotado, ele ainda a está a mexer. */
  const porRepor = (windowId: number, { depois }: Guardada) =>
    depois === undefined || (depois !== null && depois === deps.lugarDaJanela(windowId));

  /** Onde o agente a deixou: vale a primeira leitura depois de a mexer. */
  const anotar = (windowId: number, janela: Guardada) => {
    if (janela.depois !== undefined) return;
    const lugar = deps.lugarDaJanela(windowId);
    // O Windows ainda não a tirou de onde estava: lê-se mais tarde.
    if (janela.antes.estado !== "normal" && lugar === janela.de) return;
    janela.depois = lugar;
  };

  /** Antes de um chat deixar o computador: onde ficou cada janela que ele mexeu. */
  const anotarOndeFicam = (ficamCom: ReadonlyArray<JocaControlSession>) => {
    const presentes = new Set(ficamCom.map(({ threadId }) => threadId));
    for (const { threadId } of sessoes) {
      if (presentes.has(threadId)) continue;
      for (const [windowId, janela] of arrumadas.get(threadId)?.janelas ?? []) {
        anotar(windowId, janela);
      }
    }
  };

  /** Guarda onde a janela está antes de o agente a mexer. `false`: não se mexe nela. */
  const lembrar = ({
    threadId,
    windowId,
    pid,
  }: NonNullable<JocaControlDesktopPedido["arrange"]>) => {
    const sessao = sessoes.find((s) => s.threadId === threadId);
    const { arrumador } = deps;
    if (arrumador === undefined || dono.stopped) return false;
    if (sessao === undefined || !emConjunto(sessao)) return false;
    const janelas = arrumadas.get(threadId)?.janelas ?? new Map();
    const guardada = janelas.get(windowId);
    // Se o número passou para outra janela, ou a pessoa a mexeu, o «como estava» é o de agora.
    const antes =
      guardada !== undefined && arrumador.existe(guardada.antes) && porRepor(windowId, guardada)
        ? guardada.antes
        : arrumador.guardar(windowId);
    // De outro processo que não o que o servidor conferiu: nela não se mexe.
    if (antes === null || antes.processo !== pid) return false;
    janelas.set(windowId, { antes, de: deps.lugarDaJanela(windowId) });
    arrumador.soltar(windowId);
    arrumadas.set(threadId, {
      nome: sessao.name,
      linha: `control:windows:${sessao.sessionId}`,
      janelas,
    });
    return true;
  };

  /** O rato emprestado. `toque` é o último visto: outro que apareça entre ações é da pessoa. */
  let rato:
    | {
        readonly threadId: string;
        readonly acaba: number;
        toque: number | undefined;
        aAgir: boolean;
        readonly parar: () => void;
      }
    | undefined;
  const NINGUEM = { threadId: "", toque: 0, desde: 0 };
  let aEspera: { readonly threadId: string; readonly toque: number; readonly desde: number } =
    NINGUEM;

  /**
   * Só a memória: quem chama grava `mouse: null` na mesma escrita que o resto. Todas as saídas
   * passam por aqui, e os botões da app voltam a apanhar cliques mesmo que o resto falhe.
   */
  const esquecerRato = () => {
    if (rato === undefined) return;
    const { aAgir, parar } = rato;
    rato = undefined;
    parar();
    try {
      // Uma ação a meio cai com o serviço: nem o tempo nem o «Parar» esperam por ela.
      if (aAgir) cortar();
    } finally {
      deps.passarCliques(false);
    }
    // O que o agente injetou não conta como a pessoa a mexer na janela.
    deps.donoNaJanela([]);
  };

  /** Corta a ação a meio e mostra quando não o conseguiu: um «Parar» nunca falha calado. */
  const cortar = () => {
    const corte = cortesAte;
    const acabou = (saiu: boolean) => {
      // De antes de retomar, já não interessa.
      if (corte !== cortesAte || naoCortou === !saiu) return;
      naoCortou = !saiu;
      desenhar();
    };
    try {
      deps.matarDriver().then(acabou, () => acabou(false));
    } catch {
      acabou(false);
    }
  };

  const esquecerCorte = () => {
    cortesAte += 1;
    naoCortou = false;
  };

  const tirarRato = () => {
    if (rato === undefined) return;
    esquecerRato();
    gravar({ ...dono, mouse: null });
    desenhar();
  };

  const guardarRato = () => {
    if (rato === undefined) return;
    if (deps.agora() >= rato.acaba || (!rato.aAgir && deps.ultimoToque() !== rato.toque)) {
      tirarRato();
    }
  };

  const tratarRato = ({
    step,
    threadId,
    windowId,
  }: JocaControlMouseStep): "busy" | "mouse" | undefined => {
    if (step === "take") {
      const toque = deps.ultimoToque();
      const ocupado = rato !== undefined && rato.threadId !== threadId;
      if (dono.stopped || toque === undefined || windowId === undefined || ocupado) return "mouse";
      if (aEspera.threadId !== threadId || aEspera.toque !== toque) {
        aEspera = { threadId, toque, desde: deps.agora() };
      }
      if (deps.agora() - aEspera.desde < QUIETO_MS) return "busy";
      esquecerRato();
      aEspera = NINGUEM;
      gravar({
        ...dono,
        mouse: { threadId, windowId, until: deps.hora() + JOCA_CONTROL_MOUSE_MS },
      });
      if (porGravar()) {
        // O que não ficou gravado não pode aparecer no ficheiro quando o disco voltar.
        dono = { ...dono, mouse: null };
        return "mouse";
      }
      rato = {
        threadId,
        acaba: deps.agora() + JOCA_CONTROL_MOUSE_MS,
        toque,
        aAgir: false,
        parar: deps.repetir(guardarRato, INTERVALO_MS),
      };
      deps.passarCliques(true);
      desenhar();
      return undefined;
    }
    guardarRato();
    if (rato?.threadId !== threadId) return step === "release" ? undefined : "mouse";
    if (step === "release") tirarRato();
    else {
      rato.aAgir = step === "act";
      rato.toque = deps.ultimoToque();
    }
    return undefined;
  };

  const gravar = (novo: JocaControlOwner) => {
    dono = novo;
    try {
      deps.escrever(ficheiro, dono);
    } catch {
      pararDeInsistir ??= deps.repetir(insistir, REPETIR_ESCRITA_MS);
      return;
    }
    gravado = true;
    escolhaPerdida = false;
    pararDeInsistir?.();
    pararDeInsistir = undefined;
  };

  /** O que solta o agente só vale depois de gravado: o servidor lê o ficheiro, não a memória. */
  const soltar = (novo: JocaControlOwner) => {
    const antes = dono;
    gravar(novo);
    if (porGravar()) dono = antes;
  };

  // Sem conseguir gravar, o servidor pode não saber que é para parar: desliga-se o serviço.
  const insistir = () => {
    if (dono.stopped || dono.paused) cortar();
    gravar(dono);
    if (!porGravar()) desenhar();
  };

  const linhas = () => {
    const pt = deps.portugues();
    const t = (portugues: string, ingles: string) => (pt ? portugues : ingles);
    const novas = new Map<string, Pick<JocaOverlaySession, "target" | "paused" | "view">>();
    if (recusado !== null) {
      novas.set(ATALHO, {
        target: null,
        paused: false,
        view: {
          title: t("Escolhe outro atalho para parar", "Pick another stop shortcut"),
          detail: t(
            `${recusado} está ocupado. Muda-o em Definições, Utilização do computador.`,
            `${recusado} is taken. Change it in Settings, Computer use.`,
          ),
          buttons: [botao("fechar-atalho", t("Fechar", "Close"))],
        },
      });
    }
    // Só com o agente fora delas: a meio do trabalho, «Parar» vem primeiro.
    for (const [threadId, { nome, linha }] of arrumadas) {
      if (!dono.stopped && sessoes.some((sessao) => sessao.threadId === threadId)) continue;
      novas.set(linha, {
        target: null,
        paused: false,
        view: {
          title: t(`${nome.slice(0, 60)} arrumou janelas`, `${nome.slice(0, 60)} arranged windows`),
          detail: t(
            "Podes voltar a pô-las como estavam, uma vez",
            "You can put them back as they were, once",
          ),
          buttons: [
            botao("repor", t("Voltar a pôr como estava", "Put them back"), "primary"),
            botao("deixar", t("Deixar assim", "Keep them")),
          ],
        },
      });
    }
    // Fica até retomar, também depois de reiniciar a app: é a única saída do «Parado».
    if (dono.stopped) {
      novas.set(PARADO, {
        target: null,
        paused: true,
        view: {
          title: naoCortou
            ? t("A última ação pode não ter parado", "The last action may not have stopped")
            : t("Parado por ti", "You stopped it"),
          detail: porGravar()
            ? t(
                "Há um problema: a ordem não ficou gravada. Continuo a tentar.",
                "Something is wrong: the order was not saved. Still trying.",
              )
            : t(
                "Ninguém mexe no computador até retomares.",
                "Nothing touches the computer until you resume.",
              ),
          buttons: [botao("retomar", t("Retomar", "Resume"), "primary")],
        },
      });
      return novas;
    }
    for (const { nome, linha } of ficam.values()) {
      novas.set(linha, {
        target: null,
        paused: false,
        view: {
          title: t(
            `${nome.slice(0, 60)} deixou desenhos no ecrã`,
            `${nome.slice(0, 60)} left drawings on screen`,
          ),
          detail: t("Saem sozinhos dentro de um minuto", "They go by themselves within a minute"),
          buttons: [botao("limpar", t("Limpar", "Clear"))],
        },
      });
    }
    for (const sessao of sessoes) {
      const modo = jocaControlMode(dono, sessao);
      // Só a pessoa liga «Em conjunto»: o pedido do agente fica à vista até ela carregar.
      const pede = jocaControlAsksTogether(dono, sessao);
      const nome = sessao.name.slice(0, 60);
      if (rato?.threadId === sessao.threadId) {
        novas.set(linhaDe(sessao.sessionId), {
          target: sessao.target?.app.slice(0, 400) ?? null,
          paused: false,
          view: {
            title: t(`${nome} está com o teu rato`, `${nome} has your mouse`),
            detail: [
              t("Até 30 s · mexe no rato para acabar", "Up to 30 s · move the mouse to end"),
              sessao.target?.app.slice(0, 80),
            ]
              .filter(Boolean)
              .join(" · "),
            buttons: [botao("parar", t("Parar", "Stop"), "danger")],
          },
        });
        continue;
      }
      novas.set(linhaDe(sessao.sessionId), {
        target: sessao.target?.app.slice(0, 400) ?? null,
        paused: dono.paused,
        view: {
          // Short enough to stay whole beside three buttons.
          title: !dono.paused
            ? modo === "together"
              ? t(`${nome} no computador`, `${nome} on the computer`)
              : t(`${nome} está a usar o computador`, `${nome} is using the computer`)
            : pausa === "ouve"
              ? t("Em pausa: a ouvir-te", "Paused: listening")
              : t("Em pausa: estás a mexer", "Paused: you took over"),
          detail: [
            naoCortou
              ? t("A última ação pode não ter parado", "The last action may not have stopped")
              : null,
            escolhaPerdida
              ? t("Não ficou gravado: carrega outra vez", "Not saved: press it again")
              : null,
            pede
              ? t("Pede para trabalhar em conjunto", "Asks to work together")
              : modo === "separate"
                ? t("À parte: só por trás das tuas janelas", "Apart: only behind your windows")
                : t("Em conjunto", "Together"),
            sessao.target?.app.slice(0, 80),
          ]
            .filter(Boolean)
            .join(" · "),
          buttons: [
            botao("parar", t("Parar", "Stop"), "danger"),
            botao(
              "modo",
              modo === "separate" ? t("Em conjunto", "Together") : t("À parte", "Apart"),
              pede ? "primary" : "plain",
            ),
            ...(modo === "together" ? [botao("falar", t("Falar", "Talk"))] : []),
          ],
        },
      });
    }
    return novas;
  };

  // Quem escolhe o que se vê é o modo que a pessoa deixou: «À parte» não desenha por cima do
  // trabalho dela, salvo se ela o pediu.
  const tela = (): ReadonlyArray<Desenho> => {
    if (dono.stopped) return [];
    const deixados = [...ficam.values()].map((ficou) => ({
      nome: ficou.nome,
      ...doDesenho(ficou),
    }));
    // A pausa é de quem está a responder: o que já ficou não se esconde com ela. A falar, o dono
    // continua a ver o que lhe estavam a mostrar.
    if (dono.paused && pausa !== "ouve") return deixados;
    const aoVivo = sessoes.flatMap((sessao) => {
      const risco = riscos.get(sessao.threadId);
      if (risco === undefined) return [];
      const aDois = emConjunto(sessao);
      const cursor = aDois ? risco.cursor : undefined;
      const desenho = doDesenho(aDois || risco.asked === true ? risco : {});
      return cursor === undefined && desenho.marks.length === 0
        ? []
        : [{ nome: sessao.name, ...(cursor === undefined ? {} : { cursor }), ...desenho }];
    });
    return [...deixados, ...aoVivo];
  };

  const desenhar = () => {
    const agoraNoEcra = tela();
    const texto = JSON.stringify(agoraNoEcra);
    if (texto !== noEcra) {
      noEcra = texto;
      deps.riscar(agoraNoEcra);
    }
    const novas = linhas();
    const enviar = (
      sessionId: string,
      modes: JocaOverlaySession["modes"],
      linha: Pick<JocaOverlaySession, "target" | "paused" | "view">,
    ) => deps.mostrar({ sessionId, revision: ++revisao, owner: "controlo", modes, ...linha });
    for (const sessionId of abertas) {
      if (novas.has(sessionId)) continue;
      abertas.delete(sessionId);
      enviar(sessionId, [], { target: null, paused: false, view: { title: "" } });
    }
    for (const [sessionId, linha] of novas) {
      abertas.add(sessionId);
      enviar(sessionId, ["control"], linha);
    }
    const aOlhar =
      ficam.size > 0 ||
      arrumadas.size > 0 ||
      [...riscos.values()].some(({ marks }) => (marks?.length ?? 0) > 0);
    if (aOlhar && pararDeOlhar === undefined) {
      pararDeOlhar = deps.repetir(olhar, INTERVALO_MS);
    } else if (!aOlhar && pararDeOlhar !== undefined) {
      pararDeOlhar();
      pararDeOlhar = undefined;
    }
    const aVigiar =
      !dono.stopped &&
      (dono.paused ||
        deps.agora() < ouveAte ||
        sessoes.some(({ target }) => target?.windowId != null));
    if (aVigiar && pararDeVigiar === undefined) {
      // A primeira leitura só marca o ponto de partida: o que o dono fez antes não conta.
      deps.donoNaJanela([]);
      pararDeVigiar = deps.repetir(vigiar, INTERVALO_MS);
    } else if (!aVigiar && pararDeVigiar !== undefined) {
      pararDeVigiar();
      pararDeVigiar = undefined;
    }
  };

  const vigiar = () => {
    // Com o rato emprestado, o toque é do agente; o da pessoa vê-se em `guardarRato`.
    if (rato === undefined) {
      // Também as que já arrumou: a pessoa pode pegar numa enquanto ele vai na seguinte.
      const janelas = sessoes.flatMap(({ threadId, target }) => [
        ...(target?.windowId == null ? [] : [target.windowId]),
        ...(arrumadas.get(threadId)?.janelas.keys() ?? []),
      ]);
      if (deps.donoNaJanela(janelas)) tocadoEm = deps.agora();
    }
    acertarPausa();
  };

  /** Ninguém fica à espera de quem já não está a usar o computador. */
  const esquecerPausas = () => {
    tocadoEm = undefined;
    ouveAte = 0;
  };

  const acertarPausa = () => {
    const mexe = tocadoEm !== undefined && deps.agora() - tocadoEm < DESCANSO_MS;
    const motivo = dono.stopped ? null : mexe ? "mexe" : deps.agora() < ouveAte ? "ouve" : null;
    const paused = motivo !== null;
    if (paused === dono.paused && motivo === pausa) return;
    pausa = motivo;
    if (motivo === "mexe") riscos.clear();
    if (paused !== dono.paused) (paused ? gravar : soltar)({ ...dono, paused });
    desenhar();
  };

  const parar = () => {
    // Primeiro o ficheiro: é o que impede a próxima ação, aconteça o que acontecer a seguir.
    esquecerPausas();
    gravar({ ...dono, stops: dono.stops + 1, stopped: true, paused: false, mouse: null });
    cortar();
    anotarOndeFicam([]);
    apagarTudo();
    esquecerRato();
    desenhar();
  };

  // «Travar tudo» chegado pelo servidor: conta como um «Parar», mas quem retoma é o «Retomar» de lá.
  const travar = () => {
    esquecerPausas();
    gravar({ ...dono, stops: dono.stops + 1, paused: false, mouse: null });
    cortar();
    anotarOndeFicam([]);
    apagarTudo();
    esquecerRato();
  };

  const retomar = () => {
    esquecerPausas();
    esquecerCorte();
    soltar({ ...dono, stopped: false, paused: false });
    desenhar();
  };

  const trocarModo = (sessao: JocaControlSession) => {
    const { threadId } = sessao;
    const junto = jocaControlMode(dono, sessao) === "separate";
    (junto ? soltar : gravar)({
      ...dono,
      modes: { ...dono.modes, [threadId]: junto ? "together" : "separate" },
      clicks: { ...dono.clicks, [threadId]: (dono.clicks?.[threadId] ?? 0) + 1 },
    });
    escolhaPerdida = porGravar();
  };

  const aplicar = async (pedido: JocaControlDesktopPedido): Promise<JocaControlDesktopResposta> => {
    if (pedido.ownerFile !== ficheiro) {
      ficheiro = pedido.ownerFile;
      gravado = false;
      const la = deps.ler(ficheiro);
      if (la.stopped && !dono.stopped) dono = { ...dono, stopped: true };
    }
    for (const threadId of pedido.clear ?? []) semDesenhos(threadId);
    // Antes de esquecer o modo: é ele que diz se a pessoa estava a ver os desenhos.
    for (const threadId of pedido.ended ?? []) deixarFicar(threadId);
    const terminados = new Set(pedido.ended);
    if (Object.keys(dono.modes).some((threadId) => terminados.has(threadId))) {
      gravar({
        ...dono,
        modes: Object.fromEntries(
          Object.entries(dono.modes).filter(([threadId]) => !terminados.has(threadId)),
        ),
      });
    }
    const { arranged } = pedido;
    if (arranged !== undefined) {
      const janela = arrumadas.get(arranged.threadId)?.janelas.get(arranged.windowId);
      if (janela !== undefined) anotar(arranged.windowId, janela);
    }
    if (pedido.halt === true) travar();
    const pids = deps.pids();
    const monitors = deps.arrumador === undefined ? [] : deps.monitores();
    if (pedido.sessions.length === 0) {
      anotarOndeFicam([]);
      sessoes = [];
      // Sem chat em controlo: quem o largou a meio leva os desenhos, o que já ficou não.
      riscos.clear();
      esquecerPausas();
      recusado = null;
      tirarRato();
      if (!dono.stopped) esquecerCorte();
      deps.largarParar();
      if (dono.paused || !gravado) gravar({ ...dono, paused: false });
      desenhar();
      return { ready: true, pids, monitors };
    }
    const { registado, rotulo } = await deps.registarParar();
    if (!registado) {
      // Sem atalho para parar, o rato não fica com o agente.
      tirarRato();
      const conhecidas = new Set(sessoes.map(({ sessionId }) => sessionId));
      const mantidas = pedido.sessions.filter(({ sessionId }) => conhecidas.has(sessionId));
      anotarOndeFicam(mantidas);
      sessoes = mantidas;
      recusado = rotulo;
      desenhar();
      return { ready: false, reason: "shortcut", shortcut: rotulo, pids };
    }
    recusado = null;
    // O servidor só começa com o ficheiro escrito: daí em diante, faltar conta como «Parar».
    if (!gravado || porGravar()) gravar(dono);
    if (porGravar()) {
      // O `rest` e o `release` do servidor não chegam a `tratarRato`: solta-se já.
      tirarRato();
      desenhar();
      return { ready: false, reason: "file", pids };
    }
    anotarOndeFicam(pedido.sessions);
    sessoes = pedido.sessions;
    const presentes = new Set(sessoes.map(({ threadId }) => threadId));
    for (const threadId of riscos.keys()) if (!presentes.has(threadId)) riscos.delete(threadId);
    const { draw } = pedido;
    if (draw !== undefined && presentes.has(draw.threadId) && !dono.stopped && !dono.paused) {
      const { threadId, ...novo } = draw;
      if (novo.marks !== undefined) ficam.delete(threadId);
      // Um cursor novo não apaga os desenhos; desenhos novos trocam os anteriores.
      riscos.set(threadId, {
        ...riscos.get(threadId),
        ...novo,
        ...(novo.marks === undefined
          ? {}
          : {
              asked: novo.asked === true,
              lugar: novo.windowId === undefined ? undefined : deps.lugarDaJanela(novo.windowId),
            }),
      });
    }
    if (rato !== undefined && !sessoes.some(({ threadId }) => threadId === rato?.threadId)) {
      tirarRato();
    }
    const semRato = pedido.mouse === undefined ? undefined : tratarRato(pedido.mouse);
    const semJanela = pedido.arrange !== undefined && !lembrar(pedido.arrange);
    desenhar();
    const motivo = semRato ?? (semJanela ? "window" : undefined);
    return motivo === undefined
      ? { ready: true, pids, monitors }
      : { ready: false, reason: motivo, pids };
  };

  const pararSeHouver = () => {
    if (sessoes.length > 0) return parar();
    if (ficam.size === 0) return;
    ficam.clear();
    desenhar();
  };

  return {
    arrancar: () => {
      gravar({ ...dono, paused: false, modes: {}, clicks: {}, mouse: null });
      desenhar();
    },
    // Um de cada vez: o registo do atalho demora e um pedido antigo não pode passar à frente.
    receber: (pedido) => {
      const resposta = fila
        .then(() => aplicar(pedido))
        .catch((cause: unknown) => {
          tirarRato();
          throw cause;
        });
      fila = resposta.catch(() => undefined);
      return resposta;
    },
    parar,
    pararSeHouver,
    retomar,
    parado: () => dono.stopped,
    porVoz: (ouvido) => {
      const emUso = sessoes.length > 0;
      if (ouvido === "stop") pararSeHouver();
      else {
        ouveAte = ouvido === "hold" && emUso ? deps.agora() + SEGURA_MS : 0;
        acertarPausa();
      }
      return emUso;
    },
    semServidor: () => {
      // Já ninguém as mexe: a oferta de repor aparece sem esperar por outro servidor.
      anotarOndeFicam([]);
      sessoes = [];
      esquecerPausas();
      tirarRato();
      apagarTudo();
      desenhar();
    },
    fechar: () => {
      // O servidor ainda pode ler o ficheiro: sem a app não há «Parar», por isso não há rato.
      if (rato === undefined) return;
      esquecerRato();
      gravar({ ...dono, mouse: null });
    },
    atalhoMudou: () => {
      if (sessoes.length === 0) deps.largarParar();
    },
    carregar: (linha, acao) => {
      if (acao === "parar") return parar();
      if (acao === "retomar") return retomar();
      if (acao === "falar") {
        const sessao = sessoes.find(({ sessionId }) => linhaDe(sessionId) === linha);
        if (sessao !== undefined) deps.falar(sessao.threadId);
        return;
      }
      if (acao === "fechar-atalho") recusado = null;
      if (acao === "limpar") {
        for (const [threadId, ficou] of ficam) if (ficou.linha === linha) ficam.delete(threadId);
      }
      if (acao === "repor" || acao === "deixar") {
        for (const [threadId, arrumado] of arrumadas) {
          if (arrumado.linha !== linha) continue;
          // Uma vez só.
          arrumadas.delete(threadId);
          if (acao === "deixar") continue;
          for (const [windowId, janela] of arrumado.janelas) {
            if (porRepor(windowId, janela)) deps.arrumador?.repor(janela.antes);
          }
        }
      }
      if (acao === "modo") {
        const sessao = sessoes.find(({ sessionId }) => linhaDe(sessionId) === linha);
        if (sessao === undefined) return;
        trocarModo(sessao);
      }
      desenhar();
    },
  };
}
