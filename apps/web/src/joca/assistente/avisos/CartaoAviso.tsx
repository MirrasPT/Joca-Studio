// Joca Studio — ROT: um aviso do JOCA. «Feito» é só texto (e pontos com 👍/👎 no resumo da manhã);
// «precisa de ti» tem Aprovar/Recusar (aprovação ou proposta) e Abrir quando aponta para um fio.
// O título e o corpo vêm do servidor, já em pt-PT. REG: «pedir» de uma regra decide-se como uma
// aprovação; o teto do mês abre os limites nas Definições. COFRE-SRV: pagamento e aparelho, com biometria.
import {
  fioDoPedido,
  maquinaDoAviso,
  pedidoJaNaoEspera,
} from "@t3tools/client-runtime/state/joca-notificacoes";
import type { JocaNotice, JocaRoutineDraft } from "@t3tools/contracts";
import {
  type BotaoDoAviso,
  botaoPedeConfirmacao,
  botoesDoCartao,
  notaDoChat,
  pedidoDoAviso,
  pedidoPorMostrar,
  respondeSeNoChat,
  semOPedidoInteiro,
} from "@t3tools/shared/jocaAvisos";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { ApprovalText } from "../../../components/chat/ApprovalText";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { useThreadShell } from "../../../state/entities";
import { useEnvironmentIdentities } from "../../../state/environments";
import { rotuloDoBotao } from "../../avisos/botoes";
import { ChatNote } from "../../permissoes/NotaDoChat";
import { useWholeRequest } from "../../permissoes/inteiro";
import { ShowWhole } from "../../permissoes/MostrarTudo";
import { CartaoAparelho, CartaoPagamento } from "../cofre/CartaoPagamento";
import { isJocaAssistantWindow } from "../janela";
import { dialogoAvisosAbertoAtom } from "./estado";
import { descreverHorario, formatarQuando, rotuloDaVerificacao } from "./logica";

const FUSO_LOCAL = Intl.DateTimeFormat().resolvedOptions().timeZone;

export function CartaoAviso(props: {
  readonly notice: JocaNotice;
  readonly ocupado: boolean;
  /** False when the server did not take the answer. */
  readonly onDecidir: (
    botao: BotaoDoAviso,
    como: { readonly confirmed?: true; readonly proof?: string },
  ) => Promise<boolean>;
  readonly onVotar: (pointId: string, vote: "up" | "down" | null) => void;
  readonly onAbrir: (target: NonNullable<JocaNotice["target"]>) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { notice } = props;
  const maquinas = useEnvironmentIdentities();
  const maquina = maquinaDoAviso(notice);
  // Said only with more than one computer.
  const nomeDaMaquina =
    maquinas.length > 1
      ? maquinas.find(({ environmentId }) => environmentId === maquina)?.label
      : undefined;
  const messages = useMessages();
  const leitura = useWholeRequest(maquina, {
    requestId: pedidoPorMostrar(notice),
    text: notice.body,
    hidden: notice.hidden,
  });
  const botoes = botoesDoCartao(notice, leitura.shown);
  const decidivel = botoes.length > 0;
  // Holds the request it was asked about: a notice that moves on asks to be confirmed again.
  const [porConfirmar, setPorConfirmar] = useState<{ visto: string; botao: BotaoDoAviso } | null>(
    null,
  );
  const aConfirmar =
    decidivel && porConfirmar?.visto === pedidoDoAviso(notice) ? porConfirmar.botao : null;
  const soNoChat = notice.status === "open" && respondeSeNoChat(notice);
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
  const teto = notice.kind === "needsYou" && notice.action?.type === "spendLimit";
  const abrirLimites = () => {
    appAtomRegistry.set(dialogoAvisosAbertoAtom, null);
    void navigate({ to: "/settings/passwords", hash: "joca-cards" });
  };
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
          : pedidoJaNaoEspera(notice, fio)
            ? gt`No longer waiting`
            : null;

  return (
    <li
      data-joca-sem-traducao="atributos"
      className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm"
      aria-label={notice.title}
    >
      <div className="flex flex-wrap items-center gap-2">
        {notice.kind === "needsYou" && estado !== null ? null : (
          <Badge variant={notice.kind === "needsYou" ? "warning" : "secondary"}>
            {notice.kind === "needsYou"
              ? gt`Needs you`
              : notice.kind === "alarm"
                ? gt`Alarm`
                : gt`Done`}
          </Badge>
        )}
        {estado === null ? null : <Badge variant="outline">{estado}</Badge>}
        <span className="ms-auto text-muted-foreground text-xs tabular-nums">
          {formatarQuando(notice.createdAt)}
          {nomeDaMaquina === undefined ? null : <span translate="no"> · {nomeDaMaquina}</span>}
        </span>
      </div>
      <p data-joca-sem-traducao className="font-medium wrap-anywhere">
        {notice.title}
      </p>
      {proposta === null ? null : (
        <Proposta operation={proposta.operation} draft={proposta.draft} before={proposta.before} />
      )}
      {notice.body === "" ? null : pedido !== null ? (
        <div>
          <ApprovalText text={pedido} />
        </div>
      ) : (
        <p
          data-joca-sem-traducao
          className="whitespace-pre-wrap wrap-anywhere text-muted-foreground"
        >
          {notice.body}
        </p>
      )}
      {notice.status === "open" && notice.action?.type === "payment" ? (
        <CartaoPagamento paymentId={notice.action.paymentId} maquina={maquinaDoAviso(notice)} />
      ) : null}
      {notice.status === "open" && notice.action?.type === "approver" ? (
        <CartaoAparelho
          enrollmentId={notice.action.enrollmentId}
          maquina={maquinaDoAviso(notice)}
        />
      ) : null}
      {notice.points === undefined || notice.points.length === 0 ? null : (
        <ul className="flex flex-col gap-1">
          {notice.points.map((point) => (
            <li key={point.id} className="flex items-start gap-2">
              <p data-joca-sem-traducao className="min-w-0 flex-1 wrap-anywhere">
                {point.text}
              </p>
              <Button
                variant={point.vote === "up" ? "secondary" : "ghost"}
                size="icon-xs"
                aria-label={gt`Useful`}
                aria-pressed={point.vote === "up"}
                title={gt`Useful`}
                disabled={props.ocupado}
                onClick={() => props.onVotar(point.id, point.vote === "up" ? null : "up")}
              >
                <span aria-hidden>👍</span>
              </Button>
              <Button
                variant={point.vote === "down" ? "secondary" : "ghost"}
                size="icon-xs"
                aria-label={gt`Not useful`}
                aria-pressed={point.vote === "down"}
                title={gt`Not useful`}
                disabled={props.ocupado}
                onClick={() => props.onVotar(point.id, point.vote === "down" ? null : "down")}
              >
                <span aria-hidden>👎</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {teto && isJocaAssistantWindow ? (
        <p className="text-muted-foreground text-xs">
          {gt`Raise the cap in Settings → Vault on the computer.`}
        </p>
      ) : null}
      {semTexto ? (
        <p className="text-muted-foreground text-xs">
          {soNoChat
            ? gt`This notice doesn't show the whole request. Open the chat to answer.`
            : gt`The whole request isn't here, so it can't be approved. Ask for it again in shorter steps.`}
        </p>
      ) : null}
      {notice.status === "open" ? <ShowWhole reading={leitura} disabled={props.ocupado} /> : null}
      <ChatNote note={notaDoChat(notice, botoes)} />
      {aConfirmar !== null ? (
        <p role="alert" className="font-medium text-xs">
          {gt`This pays, buys or deletes for real. Confirm?`}
        </p>
      ) : null}
      {decidivel && notice.expiresAt !== undefined ? (
        <p className="text-muted-foreground text-xs">
          {gt`Expires ${{ time: formatarQuando(notice.expiresAt) }}`}
        </p>
      ) : null}
      {decidivel || notice.target !== undefined || (teto && !isJocaAssistantWindow) ? (
        <div className="flex flex-wrap justify-end gap-2">
          {teto && !isJocaAssistantWindow ? (
            <Button variant="outline" size="xs" onClick={abrirLimites}>
              {gt`Open limits`}
            </Button>
          ) : null}
          {notice.target === undefined ? null : (
            <Button
              variant="outline"
              size="xs"
              onClick={() => notice.target && props.onAbrir(notice.target)}
            >
              {gt({ context: "verb, opens the thread of a JOCA notice" })`Open`}
            </Button>
          )}
          {aConfirmar !== null ? (
            <>
              <Button
                variant="outline"
                size="xs"
                disabled={props.ocupado}
                onClick={() => setPorConfirmar(null)}
              >
                {gt`Cancel`}
              </Button>
              <Button
                size="xs"
                disabled={props.ocupado}
                onClick={() => {
                  setPorConfirmar(null);
                  void decidir(aConfirmar, true);
                }}
              >
                {gt`Confirm`}
              </Button>
            </>
          ) : (
            botoes.toReversed().map((botao) => (
              <Button
                key={botao}
                variant={botao === botoes[0] && !semTexto && leitura.shown ? "default" : "outline"}
                size="xs"
                disabled={props.ocupado}
                onClick={() =>
                  botaoPedeConfirmacao(botao, notice)
                    ? setPorConfirmar({ visto: pedidoDoAviso(notice), botao })
                    : void decidir(botao, false)
                }
              >
                {rotuloDoBotao(botao, messages)}
              </Button>
            ))
          )}
        </div>
      ) : null}
    </li>
  );
}

function Proposta(props: {
  readonly operation: "create" | "update" | "delete";
  readonly draft: JocaRoutineDraft | null;
  readonly before: JocaRoutineDraft | null;
}) {
  const gt = useGT();
  const name = props.draft?.name ?? props.before?.name ?? "";
  const pergunta =
    props.operation === "create"
      ? gt`Create routine «${{ name }}»?`
      : props.operation === "update"
        ? gt`Change routine «${{ name }}»?`
        : gt`Delete routine «${{ name }}»?`;
  const mostrar = props.draft ?? props.before;
  return (
    <div className="flex flex-col gap-2 rounded-sm bg-muted/40 p-2">
      <p className="font-medium">{pergunta}</p>
      {mostrar === null ? null : <Campos draft={mostrar} />}
      {props.operation === "update" && props.before !== null ? (
        <div className="flex flex-col gap-1 border-border border-t pt-2 text-muted-foreground">
          <p className="text-xs font-medium">{gt`Before`}</p>
          <Campos draft={props.before} />
        </div>
      ) : null}
    </div>
  );
}

function Campos(props: { readonly draft: JocaRoutineDraft }) {
  const gt = useGT();
  const messages = useMessages();
  const { draft } = props;
  const verificacao =
    draft.check.kind === "page"
      ? `${rotuloDaVerificacao(draft.check.kind, messages)} · ${draft.check.url}`
      : rotuloDaVerificacao(draft.check.kind, messages);
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      <dt className="text-muted-foreground">{gt`Name`}</dt>
      <dd data-joca-sem-traducao className="wrap-anywhere">
        {draft.name}
      </dd>
      <dt className="text-muted-foreground">{gt`Schedule`}</dt>
      <dd>{descreverHorario(draft.schedule, FUSO_LOCAL, messages)}</dd>
      <dt className="text-muted-foreground">{gt`Instructions`}</dt>
      <dd data-joca-sem-traducao className="whitespace-pre-wrap wrap-anywhere">
        {draft.instructions}
      </dd>
      <dt className="text-muted-foreground">{gt`What it checks`}</dt>
      <dd data-joca-sem-traducao className="wrap-anywhere">
        {verificacao}
      </dd>
      <dt className="text-muted-foreground">{gt`What it can do`}</dt>
      <dd>{gt`Only read. To send, delete, publish or pay, it asks you first.`}</dd>
    </dl>
  );
}
