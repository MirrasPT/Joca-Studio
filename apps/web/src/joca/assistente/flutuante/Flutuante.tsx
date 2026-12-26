// Joca Studio — JOCA-OLHO: o JOCA flutuante, direção B «Olho e balões». Não há janela: o olho, os balões que
// somem sozinhos e, aberto, as pílulas, os últimos dois balões e a linha. A conversa longa e o detalhe abrem na
// janela principal; esta nunca monta o chat, por isso nunca marca o chat do JOCA como visto.
import { maquinaDoAviso } from "@t3tools/client-runtime/state/joca-notificacoes";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, JocaNotice, JocaWorker, ScopedThreadRef } from "@t3tools/contracts";
import {
  avisosPorMostrar,
  chaveDoAviso,
  idDaNotificacao,
  lerIdDaNotificacao,
} from "@t3tools/shared/jocaAvisos";
import { useGT, useMessages } from "gt-react";
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

import { observeResize } from "../../../lib/observeResize";
import type { TextFieldSpeech } from "../../../speech/useTextFieldSpeech";
import { useProjects, useQuietThreadShell } from "../../../state/entities";
import { useEnvironmentShellStatus } from "../../../state/shell";
import { type EstadoDoChat, estadoDoChat } from "../../navegacao/navegacao.logic";
import { formatarHora } from "../atividade/logica";
import { useAtividadeDoJoca } from "../atividade/rpc";
import { contarPorVer } from "../avisos/logica";
import { marcarVistos, useAvisosDoJoca } from "../avisos/rpc";
import { textoFora, textoVarias, useCasaDoJoca } from "../casa";
import { useChatDoJoca } from "../chat";
import {
  type AlvoNaPrincipal,
  type AtalhoDoJoca,
  type Disposicao,
  falhaDaPonte,
  type IdDoMenu,
  lerAtalho,
  lerDisposicao,
  lerEscolhaDoMenu,
  ponteDoAssistente,
} from "../ponte";
// `Baloes.tsx` e `baloes.ts` colidiam em discos sem distinção de maiúsculas (Windows, macOS).
import { Baloes } from "./BaloesDoOlho";
import {
  type Balao,
  expirar,
  juntar,
  novoBalao,
  proximaExpiracao,
  tirar,
  visiveis,
} from "./baloes";
import { DitadoDoJoca, LinhaDeEntrada, useEnviarAoJoca } from "./LinhaDeEntrada";
import {
  estadoDoOlho,
  OLHO_FEITO_MS,
  OLHO_OLHAR_MAX_MS,
  OLHO_PENSAR_MAX_MS,
  pilulas,
  primeiraFrase,
  resumirResposta,
  rotuloDaTecla,
  satelites,
  temBrilho,
  fecharAoPerderFoco,
} from "./logica";
import { Pilulas } from "./Pilulas";
import { Presenca } from "./Presenca";
import { dentroDeAlguma, deveAtravessar, mudouAtravessar } from "./regioes";
import { useConversa } from "./useConversa";
import "./flutuante.css";

// O renderer mede o conteúdo sem a margem da sombra (`padding` da raiz; MARGEM_SOMBRA no principal).
const MARGEM_SOMBRA = 44;
// Lei 1: à espera de uma resposta, nunca para sempre.
const TETO_DA_RESPOSTA_MS = 15 * 60_000;
const ABRIR_CHAT_MS = 6_000;
const DISPOSICAO_INICIAL: Disposicao = { lado: "esquerda", vertical: "cima" };

const ALVO_DO_MENU: Record<IdDoMenu, AlvoNaPrincipal> = {
  abrirChat: { tipo: "chat" },
  avisos: { tipo: "avisos", aba: "avisos" },
  atividade: { tipo: "avisos", aba: "atividade" },
  memoria: { tipo: "memoria" },
};

interface Aguardar {
  readonly messageId: string;
  readonly desde: number;
  readonly viTrabalhar: boolean;
}

export function Flutuante(props: { readonly comSessao: boolean }) {
  const { environmentId, root, projeto, chat } = useChatDoJoca();
  const [texto, setTexto] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const shell = useQuietThreadShell(chat);
  const listaPronta = useEnvironmentShellStatus(environmentId) === "live";
  // Sem a lista de chats do servidor, «ainda não falámos» seria um palpite.
  const disponivel =
    props.comSessao && environmentId !== null && root !== null && (chat !== null || listaPronta);
  const vista = (speech: TextFieldSpeech | null) => (
    <FlutuanteVista
      disponivel={disponivel}
      environmentId={environmentId}
      chat={chat}
      shell={shell}
      speech={speech}
      texto={texto}
      onTexto={setTexto}
      textareaRef={textareaRef}
    />
  );
  if (environmentId === null) return vista(null);
  return (
    <DitadoDoJoca
      environmentId={environmentId}
      projectId={projeto?.id ?? null}
      texto={texto}
      textareaRef={textareaRef}
      onTexto={setTexto}
      desativado={!disponivel || chat === null}
    >
      {vista}
    </DitadoDoJoca>
  );
}

function FlutuanteVista(props: {
  readonly disponivel: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly chat: ScopedThreadRef | null;
  readonly shell: EnvironmentThreadShell | null;
  readonly speech: TextFieldSpeech | null;
  readonly texto: string;
  readonly onTexto: (texto: string) => void;
  readonly textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const { chat, shell, speech } = props;
  const gt = useGT();
  const messages = useMessages();
  const ponte = ponteDoAssistente();
  const casa = useCasaDoJoca();
  const projects = useProjects();
  const avisos = useAvisosDoJoca().data;
  const workers = useAtividadeDoJoca().data?.workers ?? [];
  const enviarAoJoca = useEnviarAoJoca(chat, shell);
  const estadoChat: EstadoDoChat | null = shell === null ? null : estadoDoChat(shell);
  const fase = speech?.state.phase ?? "idle";

  const [aberto, setAberto] = useState(false);
  const [disposicao, setDisposicao] = useState(DISPOSICAO_INICIAL);
  const [fila, setFila] = useState<ReadonlyArray<Balao>>([]);
  const [agora, setAgora] = useState(() => Date.now());
  const [jocaDesde, setJocaDesde] = useState<number | null>(null);
  const [feitoEm, setFeitoEm] = useState<number | null>(null);
  const [mudaramEm, setMudaramEm] = useState<number | null>(null);
  const [depois, setDepois] = useState<ReadonlySet<string>>(() => new Set());
  const [aguardar, setAguardar] = useState<Aguardar | null>(null);
  const [teto, setTeto] = useState(false);
  const [atalho, setAtalho] = useState<AtalhoDoJoca | null>(null);

  const raiz = useRef<HTMLDivElement | null>(null);
  const conversa = useConversa(chat, aberto || aguardar !== null, aguardar?.messageId ?? null);

  const juntarAgora = (balao: Omit<Balao, "criadoEm" | "expiraEm"> & { expiraEm?: number }) => {
    const t = Date.now();
    setAgora(t);
    setFila((atual) => juntar(atual, novoBalao(t, balao), t));
  };

  const abrirNaPrincipal = (alvo: AlvoNaPrincipal) =>
    void ponte?.openAssistantInMain(alvo).catch(falhaDaPonte("openAssistantInMain"));

  const chatAntes = useRef<EstadoDoChat | null>(null);
  const aoMudarChat = useEffectEvent((agoraChat: EstadoDoChat | null) => {
    const antes = chatAntes.current;
    chatAntes.current = agoraChat;
    const t = Date.now();
    if (agoraChat === "trabalhar" && antes !== "trabalhar") setJocaDesde(t);
    if (antes === "trabalhar" && agoraChat !== "trabalhar") {
      setJocaDesde(null);
      setFeitoEm(t);
      setTeto(false);
    }
    setAgora(t);
    setAguardar((atual) => {
      if (atual === null) return null;
      if (agoraChat === "trabalhar") {
        return atual.viTrabalhar ? atual : { ...atual, viTrabalhar: true };
      }
      // Saiu de «trabalhar» sem resposta: deixa de esperar (desmonta o detalhe).
      return atual.viTrabalhar ? null : atual;
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync, react/set-state-in-effect -- stamps when JOCA's chat (server state) starts and stops working, for the eye's time limits
  useEffect(() => aoMudarChat(estadoChat), [estadoChat]);

  const correrAntes = useRef<ReadonlySet<string> | null>(null);
  const aCorrer = workers.filter((worker) => worker.state === "working");
  const assinatura = aCorrer
    .map((worker) => `${worker.environmentId ?? ""}:${worker.threadId}`)
    .toSorted()
    .join("|");
  const nomeDoProjeto = (worker: JocaWorker): string | null =>
    projects.find(
      (project) =>
        project.id === worker.projectId &&
        project.environmentId === (worker.environmentId ?? props.environmentId),
    )?.title ?? worker.machine;
  const aoMudarTrabalhadores = useEffectEvent((agoraACorrer: string) => {
    const chaves = new Set(agoraACorrer === "" ? [] : agoraACorrer.split("|"));
    const antes = correrAntes.current;
    correrAntes.current = chaves;
    if (antes === null || chaves.size === 0) return;
    const t = Date.now();
    setMudaramEm(t);
    setAgora(t);
    const novo = aCorrer.find(
      (worker) => !antes.has(`${worker.environmentId ?? ""}:${worker.threadId}`),
    );
    if (novo === undefined) return;
    const nome = nomeDoProjeto(novo) ?? novo.title;
    setFila((atual) =>
      juntar(
        atual,
        novoBalao(t, {
          id: "estado:abrir",
          tipo: "estado",
          texto: gt`${{ name: nome }} opening the chat…`,
          destaque: nome,
          expiraEm: t + ABRIR_CHAT_MS,
        }),
        t,
      ),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to the running workers in the activity subscription (server state) changing
  useEffect(() => aoMudarTrabalhadores(assinatura), [assinatura]);

  const [desde] = useState(() => new Date().toISOString());
  const vistos = useRef(new Set<string>());
  const mostrarResultados = useEffectEvent((novos: ReadonlyArray<JocaNotice>) => {
    const t = Date.now();
    setAgora(t);
    setFila((atual) =>
      novos.reduce((fila, notice) => {
        const worker = workers.find((w) => w.threadId === notice.target?.threadId);
        const onde = worker === undefined ? null : (nomeDoProjeto(worker) ?? worker.machine);
        const hora = formatarHora(notice.createdAt);
        const nome = idDaNotificacao(maquinaDoAviso(notice), notice.id);
        return juntar(
          fila,
          novoBalao(t, {
            id: `resultado:${nome}`,
            tipo: "resultado",
            texto: notice.title,
            titulo: primeiraFrase(notice.body.trim() === "" ? notice.title : notice.body),
            hora: onde === null ? hora : `${hora} · ${onde}`,
            noticeId: nome,
            ...(notice.target === undefined
              ? {}
              : {
                  alvo: {
                    environmentId: notice.target.environmentId,
                    threadId: notice.target.threadId,
                  },
                }),
          }),
          t,
        );
      }, atual),
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns new worker results in the notices subscription (server state) into balloons
  useEffect(() => {
    if (avisos === null || avisos === undefined) return;
    const novos = avisosPorMostrar(vistos.current, avisos, desde).filter(
      (notice) => notice.kind === "done" && notice.source.type === "workers",
    );
    for (const notice of avisosPorMostrar(vistos.current, avisos, desde)) {
      vistos.current.add(chaveDoAviso(notice));
    }
    if (novos.length > 0) mostrarResultados(novos);
  }, [avisos, desde]);

  const respostaId = aguardar === null ? null : (conversa.joca?.messageId ?? null);
  const mostrarResposta = useEffectEvent(() => {
    const joca = conversa.joca;
    if (joca === null) return;
    const t = Date.now();
    setAgora(t);
    setFila((atual) =>
      juntar(
        atual,
        novoBalao(t, {
          id: `resposta:${joca.messageId}`,
          tipo: "resposta",
          texto: resumirResposta(joca.texto),
        }),
        t,
      ),
    );
    setAguardar(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows JOCA's reply once the thread detail (server state) has it
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the reply arrives in the thread detail subscription (server state)
    if (respostaId !== null) mostrarResposta();
  }, [respostaId]);

  const prazos = [
    jocaDesde === null ? null : jocaDesde + OLHO_PENSAR_MAX_MS,
    feitoEm === null ? null : feitoEm + OLHO_FEITO_MS,
    mudaramEm === null ? null : mudaramEm + OLHO_OLHAR_MAX_MS,
    proximaExpiracao(fila),
    aguardar === null ? null : aguardar.desde + TETO_DA_RESPOSTA_MS,
  ].filter((prazo): prazo is number => prazo !== null && prazo > agora);
  const proximo = prazos.length === 0 ? null : Math.min(...prazos);
  const aoPrazo = useEffectEvent(() => {
    const t = Date.now();
    setAgora(t);
    setFila((atual) => expirar(atual, t));
    if (aguardar !== null && t >= aguardar.desde + TETO_DA_RESPOSTA_MS) {
      setAguardar(null);
      setTeto(true);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one timer to the next deadline: balloons expire and the eye's states have time limits
  useEffect(() => {
    if (proximo === null) return;
    const timer = window.setTimeout(() => aoPrazo(), Math.max(0, proximo - Date.now()));
    return () => window.clearTimeout(timer);
  }, [proximo]);

  const enviar = async (bruto: string) => {
    const text = bruto.trim();
    if (text === "" || chat === null) return;
    props.onTexto("");
    setTeto(false);
    setFila((atual) => tirar(atual, "estado:falha"));
    juntarAgora({ id: "dono:enviado", tipo: "dono", texto: text });
    const resultado = await enviarAoJoca(text);
    if (resultado._tag === "Enviado") {
      setAguardar({ messageId: resultado.messageId, desde: Date.now(), viTrabalhar: false });
      return;
    }
    if (resultado.razao === null) return;
    props.onTexto(text);
    juntarAgora({
      id: "estado:falha",
      tipo: "estado",
      texto: gt`Couldn't send to the assistant: ${{ reason: resultado.razao }}`,
    });
  };
  const enviarDaLinha = () => {
    if (speech === null) void enviar(props.texto);
    else speech.submitAfterDictation((text) => void enviar(text));
  };
  const falar = () => {
    if (speech === null) return;
    if (fase === "recording") {
      speech.submitAfterDictation((text) => void enviar(text));
      void speech.stop();
      return;
    }
    setAberto(true);
    if (!speech.available) {
      juntarAgora({
        id: "estado:voz",
        tipo: "estado",
        texto: speech.state.error ?? gt`Set up voice in Settings → Voice.`,
      });
      return;
    }
    if (fase === "idle" || fase === "error") void speech.start();
  };
  const aoFalar = useEffectEvent(falar);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the global shortcut the desktop main process forwards
  useEffect(() => ponte?.onAssistantTalk(() => aoFalar()), [ponte]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the global shortcut the desktop main process registered
  useEffect(() => {
    void ponte
      ?.readAssistantHotkey()
      .then((valor) => setAtalho(lerAtalho(valor)))
      .catch(falhaDaPonte("readAssistantHotkey"));
  }, [ponte]);

  const pedidoDeLayout = useRef<number | null>(null);
  const abertoPedido = useRef(false);
  const enviarLayout = useEffectEvent(() => {
    const elemento = raiz.current;
    if (elemento === null || ponte === undefined) return;
    const caixa = elemento.getBoundingClientRect();
    void ponte
      .setAssistantLayout({
        width: Math.ceil(caixa.width - 2 * MARGEM_SOMBRA),
        height: Math.ceil(caixa.height - 2 * MARGEM_SOMBRA),
        aberto: abertoPedido.current,
      })
      .then((valor) => {
        const nova = lerDisposicao(valor);
        if (nova !== null) setDisposicao(nova);
      })
      .catch(falhaDaPonte("setAssistantLayout"));
  });
  const pedirLayout = useEffectEvent((abertoAgora: boolean | null) => {
    if (abertoAgora !== null) abertoPedido.current = abertoAgora;
    if (pedidoDeLayout.current !== null) return;
    pedidoDeLayout.current = window.requestAnimationFrame(() => {
      pedidoDeLayout.current = null;
      enviarLayout();
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the content and tells the desktop main process the window size, at most once a frame
  useEffect(() => {
    const elemento = raiz.current;
    if (elemento === null) return;
    const parar = observeResize(elemento, () => pedirLayout(null));
    return () => {
      parar();
      if (pedidoDeLayout.current !== null) window.cancelAnimationFrame(pedidoDeLayout.current);
      pedidoDeLayout.current = null;
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening focuses the window in the main process even when the size did not change
  useEffect(() => pedirLayout(aberto), [aberto]);

  const rato = useRef({
    ponto: null as { readonly x: number; readonly y: number } | null,
    naJanela: false,
    aArrastar: false,
    menuAberto: false,
    atravessar: null as boolean | null,
  });
  const avaliarRato = () => {
    const estado = rato.current;
    const regioes = [...(raiz.current?.querySelectorAll("[data-joca-regiao]") ?? [])].map(
      (elemento) => elemento.getBoundingClientRect(),
    );
    const atravessar = deveAtravessar({
      dentro: estado.ponto !== null && dentroDeAlguma(estado.ponto, regioes),
      aArrastar: estado.aArrastar,
      menuAberto: estado.menuAberto,
      ratoNaJanela: estado.naJanela,
    });
    if (!mudouAtravessar(estado.atravessar, atravessar)) return;
    estado.atravessar = atravessar;
    void ponte
      ?.setAssistantMouseThrough(atravessar)
      .catch(falhaDaPonte("setAssistantMouseThrough"));
  };
  const aoMexer = useEffectEvent((event: MouseEvent) => {
    rato.current.ponto = { x: event.clientX, y: event.clientY };
    rato.current.naJanela = true;
    avaliarRato();
  });
  const aoSair = useEffectEvent(() => {
    rato.current.naJanela = false;
    avaliarRato();
  });
  const aoPerderFoco = useEffectEvent(() => {
    if (aberto && fecharAoPerderFoco({ texto: props.texto, aGravar: fase === "recording" })) {
      setAberto(false);
    }
  });
  const aoTeclar = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (speech !== null && fase !== "idle" && fase !== "error") speech.cancel();
    else setAberto(false);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwarded mouse moves, window blur and Escape come from the transparent Electron window
  useEffect(() => {
    const mexer = (event: MouseEvent) => aoMexer(event);
    const sair = () => aoSair();
    const perder = () => aoPerderFoco();
    const teclar = (event: KeyboardEvent) => aoTeclar(event);
    window.addEventListener("mousemove", mexer);
    document.addEventListener("mouseleave", sair);
    window.addEventListener("blur", perder);
    window.addEventListener("keydown", teclar);
    return () => {
      window.removeEventListener("mousemove", mexer);
      document.removeEventListener("mouseleave", sair);
      window.removeEventListener("blur", perder);
      window.removeEventListener("keydown", teclar);
    };
  }, []);

  const arrastar = (phase: "start" | "move" | "end", dx: number, dy: number) => {
    if (phase === "start") {
      rato.current.aArrastar = true;
      avaliarRato();
    }
    const pedido = ponte?.dragAssistantWindow(phase, dx, dy);
    if (phase !== "end") {
      void pedido?.catch(falhaDaPonte("dragAssistantWindow"));
      return;
    }
    rato.current.aArrastar = false;
    void pedido
      ?.then((valor) => {
        const nova = lerDisposicao(valor);
        if (nova !== null) setDisposicao(nova);
      })
      .catch(falhaDaPonte("dragAssistantWindow"));
    avaliarRato();
  };

  const abrirMenu = async () => {
    if (ponte === undefined) return;
    rato.current.menuAberto = true;
    avaliarRato();
    try {
      const escolha = lerEscolhaDoMenu(
        await ponte.showAssistantMenu([
          { id: "abrirChat", label: gt`Open the assistant in the main window`, enabled: true },
          {
            id: "avisos",
            label: gt`Notices (${{ count: contarPorVer(avisos ?? null) }})`,
            enabled: props.disponivel,
          },
          { id: "atividade", label: gt`Activity`, enabled: props.disponivel },
          { id: "memoria", label: gt`The assistant's memory`, enabled: props.disponivel },
        ]),
      );
      if (escolha !== null) abrirNaPrincipal(ALVO_DO_MENU[escolha]);
    } catch (erro) {
      falhaDaPonte("showAssistantMenu")(erro);
    } finally {
      rato.current.menuAberto = false;
      avaliarRato();
    }
  };

  const alertas = (avisos?.notices ?? []).filter(
    (notice) => notice.kind === "needsYou" && notice.status === "open",
  );
  const derivados: Balao[] = [];
  const estado = (id: string, texto: string, destaque?: string, criadoEm = 0) =>
    derivados.push({
      id,
      tipo: "estado",
      criadoEm,
      expiraEm: null,
      texto,
      ...(destaque === undefined ? {} : { destaque }),
    });
  if (!props.disponivel) {
    estado(
      "estado:fora",
      casa.tipo === "fora"
        ? textoFora(casa.host, messages)
        : gt`The assistant isn't available on this computer yet.`,
    );
  } else if (casa.tipo === "varias") {
    estado("estado:varias", textoVarias(messages));
  }
  if (estadoChat === "trabalhar") {
    if (teto) estado("estado:teto", gt`Still working. See the main window.`);
    else estado("estado:joca", gt`The assistant is thinking…`, undefined, jocaDesde ?? 0);
  }
  if (speech?.state.error) estado("estado:voz-erro", speech.state.error);
  const nomeDoAlerta = (notice: JocaNotice) => idDaNotificacao(maquinaDoAviso(notice), notice.id);
  const alerta = alertas
    .filter((notice) => !depois.has(nomeDoAlerta(notice)))
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  if (alerta !== undefined) {
    derivados.push({
      id: `alerta:${nomeDoAlerta(alerta)}`,
      tipo: "alerta",
      criadoEm: Date.parse(alerta.createdAt) || 0,
      expiraEm: null,
      texto: alerta.title,
      noticeId: nomeDoAlerta(alerta),
    });
  }
  if (speech?.preview) {
    derivados.push({
      id: "dono:vivo",
      tipo: "dono",
      criadoEm: speech.recordingStartedAt ?? agora,
      expiraEm: null,
      texto: `${speech.preview.committed}${speech.preview.tentative}`,
      vivo: fase === "recording",
    });
  }
  const conversaAberta: Balao[] = [];
  if (aberto && conversa.dono !== null) {
    conversaAberta.push({
      id: "conversa:dono",
      tipo: "dono",
      criadoEm: 1,
      expiraEm: null,
      texto: conversa.dono,
    });
  }
  if (aberto && conversa.joca !== null) {
    conversaAberta.push({
      id: "conversa:joca",
      tipo: "resposta",
      criadoEm: 2,
      expiraEm: null,
      texto: resumirResposta(conversa.joca.texto),
    });
  }
  const base = aberto
    ? fila.filter((balao) => balao.tipo !== "resposta" && balao.tipo !== "dono")
    : fila;
  const mostrados = visiveis(
    [...conversaAberta, ...derivados].reduce((todos, balao) => juntar(todos, balao, agora), base),
  );

  const brilho = temBrilho({ alertasAbertos: alertas.length, joca: estadoChat });
  const olho = estadoDoOlho({
    voz: fase,
    joca: estadoChat,
    jocaATrabalharDesde: jocaDesde,
    haTrabalhadoresACorrer: aCorrer.length > 0,
    trabalhadoresMudaramEm: mudaramEm,
    feitoEm,
    falando: false,
    agora,
  });

  const baloes = (
    <Baloes
      baloes={mostrados}
      onPrimeiraMensagem={
        aberto && props.disponivel && chat === null
          ? () => abrirNaPrincipal({ tipo: "chat" })
          : undefined
      }
      onVerAvisos={() => abrirNaPrincipal({ tipo: "avisos", aba: "avisos" })}
      onDepois={(balao) => {
        if (balao.noticeId === undefined) return;
        setDepois((atual) => new Set(atual).add(balao.noticeId ?? ""));
      }}
      onAbrirFio={(alvo) => abrirNaPrincipal({ tipo: "fio", ...alvo })}
      onVisto={(balao) => {
        setFila((atual) => tirar(atual, balao.id));
        if (balao.noticeId === undefined) return;
        void marcarVistos([lerIdDaNotificacao(balao.noticeId)]).then((resultado) => {
          if (resultado._tag === "Failure") {
            juntarAgora({ id: "estado:visto", tipo: "estado", texto: resultado.error });
          }
        });
      }}
    />
  );
  const presenca = (
    <Presenca
      estado={olho}
      brilho={brilho}
      satelites={satelites(workers, agora).map((satelite) => satelite.estado)}
      nivel={speech?.level ?? 0}
      onAlternar={() => setAberto((atual) => !atual)}
      onMenu={() => void abrirMenu()}
      onArrastar={arrastar}
    />
  );

  return (
    <div
      ref={raiz}
      data-joca-flutuante=""
      data-lado={disposicao.lado}
      data-vertical={disposicao.vertical}
      data-aberto={aberto ? "" : undefined}
    >
      {aberto ? (
        <>
          <Pilulas
            pilulas={pilulas(workers, agora)}
            onAbrir={(worker) =>
              abrirNaPrincipal({
                tipo: "fio",
                environmentId: worker.environmentId,
                threadId: worker.threadId,
              })
            }
          />
          {baloes}
          <div data-linha="">
            <LinhaDeEntrada
              texto={props.texto}
              onTexto={props.onTexto}
              textareaRef={props.textareaRef}
              desativada={!props.disponivel || chat === null}
              tecla={atalho?.registered ? rotuloDaTecla(atalho, messages) : null}
              onEnviar={enviarDaLinha}
              onFalar={falar}
            />
            {presenca}
          </div>
        </>
      ) : (
        <div data-linha="">
          {baloes}
          {presenca}
        </div>
      )}
    </div>
  );
}
