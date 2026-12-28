// Joca Studio (ROT): os avisos do JOCA no telemóvel. Aberto por `?id=…&visto=…&decisao=<botão>`
// (notificação Android), espera pela ligação e decide uma só vez. COFRE-SRV: um pagamento só abre
// o ecrã de aprovar (impressão digital), nunca se decide pela ligação. JOCA-V2: destino das
// novidades de cada rotina e as rotinas feitas prontas a ligar.
import type { StaticScreenProps } from "@react-navigation/native";
import {
  fioDoPedido,
  maquinaDoAviso,
  pedidoJaNaoEspera,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import type {
  EnvironmentId,
  JocaNotice,
  JocaRoutineDelivery,
  JocaRoutineDraft,
  JocaRoutinesSnapshot,
  JocaRoutineSummary,
} from "@t3tools/contracts";
import {
  type BotaoDoAviso,
  botoesDoCartao,
  DECISOES_DO_BOTAO,
  notaDoChat,
  botaoPedeConfirmacao,
  idDaNotificacao,
  pedidoDoAviso,
  pedidoPorMostrar,
  respondeSeNoChat,
  semOPedidoInteiro,
} from "@t3tools/shared/jocaAvisos";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { ApprovalText } from "../../features/threads/PendingApprovalCard";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { useThreadShell } from "../../state/entities";
import { SeccaoAtividade } from "../atividade/SeccaoAtividade";
import { AprovarPagamento } from "../cofre/AprovarPagamento";
import { AppFechada } from "./AppFechada";
import { SeccaoCofre } from "../cofre/SeccaoCofre";
import { SeccaoPagamentos } from "../cofre/SeccaoPagamentos";
import { useAssistentes } from "../rotinas/assistentes";
import { ChatNote } from "../permissoes/NotaDoChat";
import { useWholeRequest } from "../permissoes/inteiro";
import { ShowWhole } from "../permissoes/MostrarTudo";
import { rotuloDoBotao } from "./botoes";
import { acaoDaLigacao, lerLigacao } from "./ligacao";
import { gastarCodigo } from "./nativo";
import {
  descreverHorario,
  descricaoDaVerificacao,
  estadoDaLista,
  formatarQuando,
  proximasCorridas,
  rotinasProntas,
  rotuloDaEntrega,
  rotuloDaVerificacao,
} from "./logica";
import {
  decidirAviso,
  ligarRotina,
  lerRotinas,
  marcarVistosNasMaquinas,
  mudarEntrega,
  useAmbienteDoJoca,
  useAvisosDeTodas,
  useAvisosDoJoca,
  votarPonto,
} from "./rpc";
import { VersaoNovaNoSino } from "../atualizacoes/VersaoNovaNoSino";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";

// A ligação da notificação decide uma vez, mesmo que o ecrã volte a montar.
const ligacoesTratadas = new Set<string>();
const ESPERA_DA_LIGACAO_MS = 20_000;
const FUSO_LOCAL = Intl.DateTimeFormat().resolvedOptions().timeZone;
const ENTREGAS: ReadonlyArray<JocaRoutineDelivery> = ["chat", "notice", "both"];

type Mensagem = { readonly erro: boolean; readonly texto: string } | null;

export function JocaAvisosRouteScreen({
  route,
}: StaticScreenProps<
  | {
      readonly id?: string;
      readonly visto?: string;
      readonly decisao?: string;
      readonly codigo?: string;
      readonly env?: string;
    }
  | undefined
>) {
  const gt = useGT();
  const messages = useMessages();
  const casa = useAmbienteDoJoca();
  const ligacao = lerLigacao(route.params);
  // A notification from another machine is read and answered there.
  const ambiente = (ligacao?.ambiente as EnvironmentId | null | undefined) ?? casa;
  const avisos = useAvisosDoJoca(ambiente);
  const todos = useAvisosDeTodas();
  const [mensagem, setMensagem] = useState<Mensagem>(null);
  const [ocupado, setOcupado] = useState(false);
  const [rotinas, setRotinas] = useState<JocaRoutinesSnapshot | null>(null);
  // `undefined` = segue a ligação; `null` = fechado pelo dono; um pedido = aberto pelo dono.
  const [pagamentoEscolhido, setPagamentoEscolhido] = useState<
    { readonly paymentId: string; readonly maquina: EnvironmentId } | null | undefined
  >(undefined);
  const vistos = useRef(new Set<string>());
  const ligacaoId = ligacao?.id ?? null;
  const ligacaoVisto = ligacao?.visto ?? null;
  const ligacaoDecisao = ligacao?.decisao ?? null;
  const ligacaoCodigo = ligacao?.codigo ?? null;
  const ligacaoAmbiente = ligacao?.ambiente ?? undefined;
  // The link is for one machine; the list is every machine's.
  const notices = todos?.notices;
  const lista = estadoDaLista(todos, ambiente);
  const daLigacao = ambiente === null ? undefined : avisos.data?.notices;
  const acaoDaNotificacao = acaoDaLigacao(ligacao, daLigacao);
  const pagamentoAberto =
    pagamentoEscolhido !== undefined
      ? pagamentoEscolhido
      : acaoDaNotificacao.tipo === "abrirPagamento" && ambiente !== null
        ? { paymentId: acaoDaNotificacao.paymentId, maquina: ambiente }
        : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a notification button opened this screen: once the notices arrive, decide that notice on the server (a payment only opens, above)
  useEffect(() => {
    if (ligacaoId === null) return;
    const nome = idDaNotificacao(ligacaoAmbiente, ligacaoId);
    const chave = `${nome}:${ligacaoVisto ?? ""}:${ligacaoDecisao ?? "abrir"}`;
    if (ligacoesTratadas.has(chave)) return;
    const acao = acaoDaLigacao(
      { id: ligacaoId, visto: ligacaoVisto, decisao: ligacaoDecisao, codigo: ligacaoCodigo },
      daLigacao,
    );
    if (acao.tipo === "esperar") {
      const timer = setTimeout(
        () => setMensagem({ erro: true, texto: gt`Couldn't reach the server in time.` }),
        ESPERA_DA_LIGACAO_MS,
      );
      return () => clearTimeout(timer);
    }
    ligacoesTratadas.add(chave);
    if (acao.tipo !== "decidirAviso" || ambiente === null) return;
    // Not from a button this phone drew: the card stays for the person to answer.
    if (!gastarCodigo(nome, acao.codigo)) return;
    const { decision, ...resto } = DECISOES_DO_BOTAO[acao.botao];
    void decidirAviso(ambiente, { id: acao.id, seen: acao.visto, decision, ...resto }).then(
      (resultado) =>
        setMensagem(
          resultado._tag === "Failure"
            ? { erro: true, texto: `${gt`Couldn't decide this notice`}: ${resultado.error}` }
            : { erro: false, texto: decision === "approve" ? gt`Approved` : gt`Declined` },
        ),
    );
  }, [
    ligacaoId,
    ligacaoVisto,
    ligacaoDecisao,
    ligacaoCodigo,
    ligacaoAmbiente,
    ambiente,
    daLigacao,
    gt,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the routines from the server once JOCA's server is connected
  useEffect(() => {
    if (ambiente === null) return;
    let atual = true;
    void lerRotinas(ambiente).then((resultado) => {
      if (atual && resultado._tag === "Success") setRotinas(resultado.value);
      else if (resultado._tag === "Failure")
        console.warn("[joca-avisos] routinesRead failed", resultado.error);
    });
    return () => {
      atual = false;
    };
  }, [ambiente]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server the owner has now seen the "done" notices on screen
  useEffect(() => {
    const porVer = (notices ?? [])
      .filter(
        (n) =>
          n.kind !== "needsYou" &&
          n.status === "open" &&
          !vistos.current.has(idDaNotificacao(n.maquina, n.id)),
      )
      .slice(0, 100);
    if (porVer.length === 0) return;
    for (const n of porVer) vistos.current.add(idDaNotificacao(n.maquina, n.id));
    void marcarVistosNasMaquinas(porVer, casa).then((resultado) => {
      if (resultado._tag === "Success") return;
      for (const nome of resultado.falhados) vistos.current.delete(nome);
      console.warn("[joca-avisos] noticesMarkSeen failed", resultado.error);
    });
  }, [casa, notices]);

  const agir = async (
    titulo: string,
    acao: () => Promise<{ readonly _tag: string; readonly error?: string }>,
  ) => {
    setOcupado(true);
    const resultado = await acao();
    setOcupado(false);
    if (resultado._tag === "Failure") {
      setMensagem({ erro: true, texto: `${titulo}: ${resultado.error ?? ""}` });
    }
    return resultado._tag !== "Failure";
  };

  // JOCA-V2: mudar uma rotina e reler o resumo do servidor.
  const mudarRotina = async (
    acao: (
      environmentId: EnvironmentId,
    ) => Promise<{ readonly _tag: string; readonly error?: string }>,
  ) => {
    if (ambiente === null) return;
    await agir(gt`Couldn't save the change`, () => acao(ambiente));
    const novo = await lerRotinas(ambiente);
    if (novo._tag === "Success") setRotinas(novo.value);
  };

  // The routines and the sections below are the home machine's: off, they stay out.
  const daCasa = ambiente === null || rotinas === null ? [] : rotinas.routines;
  const { parado } = useAssistentes(ambiente);
  const proximas = parado ? [] : proximasCorridas(daCasa);
  const prontas = rotinasProntas(daCasa);
  const escolherEntrega = (routine: JocaRoutineSummary) => (delivery: JocaRoutineDelivery) =>
    void mudarRotina((env) => mudarEntrega(env, routine.id, delivery));

  return (
    <SettingsScreen title={gt`Notices`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4 pb-10"
      >
        <VersaoNovaNoSino />
        <AppFechada />
        {mensagem === null ? null : (
          <Text
            className={mensagem.erro ? "text-sm text-danger-foreground" : "text-sm text-foreground"}
            accessibilityRole="alert"
          >
            {mensagem.texto}
          </Text>
        )}
        {pagamentoAberto === null ? null : (
          <AprovarPagamento
            environmentId={pagamentoAberto.maquina}
            paymentId={pagamentoAberto.paymentId}
            onFechar={() => setPagamentoEscolhido(null)}
          />
        )}
        {lista === "semServidor" ? (
          <Text className="text-sm text-foreground-muted">
            {gt`The assistant isn't available on this phone's servers yet.`}
          </Text>
        ) : lista === "aCarregar" ? (
          <Text className="text-sm text-foreground-muted">{avisos.error ?? gt`Loading…`}</Text>
        ) : lista === "vazia" ? (
          <Text className="text-sm text-foreground-muted">{gt`No notices yet.`}</Text>
        ) : (
          notices?.map((notice) => (
            <Cartao
              key={idDaNotificacao(notice.maquina, notice.id)}
              notice={notice}
              ocupado={ocupado}
              onAbrirPagamento={(paymentId) =>
                setPagamentoEscolhido({ paymentId, maquina: notice.maquina })
              }
              onDecidir={(botao, como) =>
                agir(gt`Couldn't decide this notice`, () =>
                  decidirAviso(notice.maquina, {
                    id: notice.id,
                    seen: pedidoDoAviso(notice),
                    ...DECISOES_DO_BOTAO[botao],
                    ...como,
                  }),
                )
              }
              onVotar={(pointId, vote) =>
                void agir(gt`Couldn't save the change`, () =>
                  votarPonto(notice.maquina, { id: notice.id, pointId, vote }),
                )
              }
            />
          ))
        )}
        {prontas.length === 0 || rotinas === null ? null : (
          <View className="gap-2 pt-4">
            <Text className="text-sm font-t3-medium text-foreground">{gt`Ready to turn on`}</Text>
            {prontas.map((routine) => (
              <View
                key={routine.id}
                className="gap-1.5 rounded-xl border border-dashed border-border p-3"
              >
                <Text className="text-sm text-foreground">{routine.name}</Text>
                <Text className="text-xs text-foreground-muted">
                  {rotuloDaVerificacao(routine.check, messages, rotinas.tasksService?.name)} ·{" "}
                  {descreverHorario(routine.schedule, rotinas.timeZone, messages)}
                </Text>
                <Text className="text-xs text-foreground">
                  {descricaoDaVerificacao(routine.check, messages)}
                </Text>
                <Entregas
                  routine={routine}
                  ocupado={ocupado}
                  onEscolher={escolherEntrega(routine)}
                />
                <Button
                  label={gt`Turn on`}
                  size="compact"
                  tone="primary"
                  disabled={ocupado}
                  onPress={() => void mudarRotina((env) => ligarRotina(env, routine.id))}
                />
              </View>
            ))}
          </View>
        )}
        {proximas.length === 0 || rotinas === null ? null : (
          <View className="gap-2 pt-4">
            <Text className="text-sm font-t3-medium text-foreground">{gt`Upcoming runs`}</Text>
            {proximas.map((routine) => (
              <View key={routine.id} className="gap-1.5 rounded-xl border border-border p-3">
                <Text className="text-sm text-foreground">{routine.name}</Text>
                <Text className="text-xs text-foreground-muted">
                  {descreverHorario(routine.schedule, rotinas.timeZone, messages)} ·{" "}
                  {gt`Next run ${{ time: formatarQuando(routine.nextRunAt, rotinas.timeZone) }}`}
                </Text>
                <Entregas
                  routine={routine}
                  ocupado={ocupado}
                  onEscolher={escolherEntrega(routine)}
                />
              </View>
            ))}
          </View>
        )}
        {ambiente === null ? null : <SeccaoPagamentos ambiente={ambiente} />}
        {ambiente === null ? null : <SeccaoCofre key={ambiente} ambiente={ambiente} />}
        {ambiente === null ? null : <SeccaoAtividade ambiente={ambiente} />}
      </ScrollView>
    </SettingsScreen>
  );
}

/** JOCA-V2: para onde vão as novidades desta rotina: o chat do JOCA, os avisos ou ambos. */
function Entregas(props: {
  readonly routine: JocaRoutineSummary;
  readonly ocupado: boolean;
  readonly onEscolher: (delivery: JocaRoutineDelivery) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { routine } = props;
  return (
    <View className="flex-row flex-wrap items-center gap-1.5">
      <Text className="text-xs text-foreground-muted">{gt`News goes to`}</Text>
      {ENTREGAS.map((entrega) => (
        <Chip
          key={entrega}
          label={rotuloDaEntrega(entrega, messages)}
          selected={routine.delivery === entrega}
          disabled={props.ocupado}
          accessibilityLabel={gt`${{ name: routine.name }}: send news to ${{ destination: rotuloDaEntrega(entrega, messages) }}`}
          onPress={() => {
            if (routine.delivery !== entrega) props.onEscolher(entrega);
          }}
        />
      ))}
    </View>
  );
}

function Cartao(props: {
  readonly notice: JocaNotice;
  readonly ocupado: boolean;
  readonly onAbrirPagamento: (paymentId: string) => void;
  /** False when the server did not take the answer. */
  readonly onDecidir: (
    botao: BotaoDoAviso,
    como: { readonly confirmed?: true; readonly proof?: string },
  ) => Promise<boolean>;
  readonly onVotar: (pointId: string, vote: "up" | "down" | null) => void;
}) {
  const gt = useGT();
  const { notice } = props;
  const pagamento =
    notice.status === "open" && notice.action?.type === "payment" ? notice.action.paymentId : null;
  const messages = useMessages();
  const maquina = maquinaDoAviso(notice);
  const leitura = useWholeRequest(maquina, {
    requestId: pedidoPorMostrar(notice),
    text: notice.body,
    hidden: notice.hidden,
  });
  const botoes = botoesDoCartao(notice, leitura.shown);
  const decidivel = botoes.length > 0;
  const semTexto = notice.status === "open" && semOPedidoInteiro(notice);
  const { action } = notice;
  // What a yes would let through, whole and as it will run; any other notice is plain text.
  const pedido =
    decidivel &&
    (action?.type === "rule" || action?.type === "permission" || action?.type === "approval")
      ? leitura.text
      : null;
  const decidir = async (botao: BotaoDoAviso, confirmado: boolean) => {
    const como = { ...leitura.proof, ...(confirmado ? { confirmed: true as const } : {}) };
    if (!(await props.onDecidir(botao, como))) leitura.again();
  };
  const fioId = fioDoPedido(notice);
  const fio = useThreadShell(
    fioId === null || maquina === undefined ? null : { environmentId: maquina, threadId: fioId },
  );
  // Holds the request it was asked about: a notice that moves on asks to be confirmed again.
  const [porConfirmar, setPorConfirmar] = useState<{ visto: string; botao: BotaoDoAviso } | null>(
    null,
  );
  const aConfirmar =
    decidivel && porConfirmar?.visto === pedidoDoAviso(notice) ? porConfirmar.botao : null;
  const maquinas = useSavedEnvironmentLabels();
  const nomeDaMaquina =
    maquinas.size > 1 && maquina !== undefined ? maquinas.get(maquina) : undefined;
  // A routine that was stopped asks with its title alone: nothing about it would change.
  const proposta =
    notice.action?.type === "proposal" && notice.source.type === "proposal"
      ? notice.action.proposal
      : null;
  const estado =
    notice.status === "approved"
      ? gt`Approved`
      : notice.status === "declined"
        ? gt`Declined`
        : notice.status === "expired"
          ? gt`Expired`
          : notice.kind === "needsYou"
            ? pedidoJaNaoEspera(notice, fio)
              ? gt`No longer waiting`
              : gt`Needs you`
            : notice.kind === "alarm"
              ? gt`Alarm`
              : gt`Done`;
  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      <Text className="text-xs text-foreground-muted">
        {estado} · {formatarQuando(notice.createdAt)}
        {nomeDaMaquina === undefined ? null : ` · ${nomeDaMaquina}`}
      </Text>
      <Text className="text-sm font-t3-medium text-foreground">{notice.title}</Text>
      {proposta === null ? null : (
        <Proposta operation={proposta.operation} draft={proposta.draft} before={proposta.before} />
      )}
      {notice.body === "" ? null : pedido !== null ? (
        <ApprovalText text={pedido} />
      ) : (
        <Text className="text-sm text-foreground-muted">{notice.body}</Text>
      )}
      {(notice.points ?? []).map((point) => (
        <View key={point.id} className="flex-row items-start gap-2">
          <Text className="flex-1 text-sm text-foreground">{point.text}</Text>
          {(["up", "down"] as const).map((vote) => (
            <Pressable
              key={vote}
              accessibilityRole="button"
              accessibilityLabel={vote === "up" ? gt`Useful` : gt`Not useful`}
              accessibilityState={{ selected: point.vote === vote, disabled: props.ocupado }}
              disabled={props.ocupado}
              hitSlop={6}
              onPress={() => props.onVotar(point.id, point.vote === vote ? null : vote)}
              style={({ pressed }) => ({
                opacity: pressed || props.ocupado ? 0.5 : point.vote === vote ? 1 : 0.55,
              })}
            >
              <Text className="text-base">{vote === "up" ? "👍" : "👎"}</Text>
            </Pressable>
          ))}
        </View>
      ))}
      {notice.kind === "needsYou" && notice.action?.type === "spendLimit" ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Raise the cap in Settings → Vault on the computer.`}
        </Text>
      ) : null}
      {semTexto ? (
        <Text className="text-xs text-foreground-muted">
          {respondeSeNoChat(notice)
            ? gt`This notice doesn't show the whole request. Open the chat to answer.`
            : gt`The whole request isn't here, so it can't be approved. Ask for it again in shorter steps.`}
        </Text>
      ) : null}
      {notice.status === "open" ? <ShowWhole reading={leitura} disabled={props.ocupado} /> : null}
      <ChatNote note={notaDoChat(notice, botoes)} />
      {aConfirmar !== null ? (
        <Text accessibilityRole="alert" className="text-xs font-t3-medium text-foreground">
          {gt`This pays, buys or deletes for real. Confirm?`}
        </Text>
      ) : null}
      {decidivel && notice.expiresAt !== undefined ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Expires ${{ time: formatarQuando(notice.expiresAt) }}`}
        </Text>
      ) : null}
      {pagamento === null ? null : (
        <View className="flex-row justify-end">
          <Button
            label={gt`Approve payment`}
            size="compact"
            tone="primary"
            onPress={() => props.onAbrirPagamento(pagamento)}
          />
        </View>
      )}
      {aConfirmar !== null ? (
        <View className="flex-row flex-wrap justify-end gap-2">
          <Button
            label={gt`Cancel`}
            size="compact"
            disabled={props.ocupado}
            onPress={() => setPorConfirmar(null)}
          />
          <Button
            label={gt`Confirm`}
            size="compact"
            tone="primary"
            disabled={props.ocupado}
            onPress={() => {
              setPorConfirmar(null);
              void decidir(aConfirmar, true);
            }}
          />
        </View>
      ) : decidivel ? (
        <View className="flex-row flex-wrap justify-end gap-2">
          {[...botoes].reverse().map((botao) => (
            <Button
              key={botao}
              label={rotuloDoBotao(botao, messages)}
              size="compact"
              {...(botao === botoes[0] && !semTexto && leitura.shown ? { tone: "primary" } : {})}
              disabled={props.ocupado}
              onPress={() =>
                botaoPedeConfirmacao(botao, notice)
                  ? setPorConfirmar({ visto: pedidoDoAviso(notice), botao })
                  : void decidir(botao, false)
              }
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

function Proposta(props: {
  readonly operation: "create" | "update" | "delete";
  readonly draft: JocaRoutineDraft | null;
  readonly before: JocaRoutineDraft | null;
}) {
  const gt = useGT();
  const name = props.draft?.name ?? props.before?.name ?? "";
  const mostrar = props.draft ?? props.before;
  return (
    <View className="gap-1">
      <Text className="text-sm font-t3-medium text-foreground">
        {props.operation === "create"
          ? gt`Create routine «${{ name }}»?`
          : props.operation === "update"
            ? gt`Change routine «${{ name }}»?`
            : gt`Delete routine «${{ name }}»?`}
      </Text>
      {mostrar === null ? null : <Campos draft={mostrar} />}
      {props.operation === "update" && props.before !== null ? (
        <View className="gap-1 border-t border-border pt-2">
          <Text className="text-xs text-foreground-muted">{gt`Before`}</Text>
          <Campos draft={props.before} />
        </View>
      ) : null}
    </View>
  );
}

function Campos(props: { readonly draft: JocaRoutineDraft }) {
  const gt = useGT();
  const messages = useMessages();
  const { draft } = props;
  const linhas: ReadonlyArray<readonly [string, string]> = [
    [gt`Name`, draft.name],
    [gt`Schedule`, descreverHorario(draft.schedule, FUSO_LOCAL, messages)],
    [gt`Instructions`, draft.instructions],
    [
      gt`What it checks`,
      draft.check.kind === "page"
        ? `${rotuloDaVerificacao(draft.check.kind, messages)} · ${draft.check.url}`
        : rotuloDaVerificacao(draft.check.kind, messages),
    ],
    [gt`What it can do`, gt`Only read. To send, delete, publish or pay, it asks you first.`],
  ];
  return (
    <View className="gap-1">
      {linhas.map(([rotulo, valor]) => (
        <View key={rotulo} className="gap-0.5">
          <Text className="text-xs text-foreground-muted">{rotulo}</Text>
          <Text className="text-sm text-foreground">{valor}</Text>
        </View>
      ))}
    </View>
  );
}
