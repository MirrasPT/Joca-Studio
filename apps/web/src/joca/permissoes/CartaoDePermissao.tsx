import { useAtomValue } from "@effect/atom-react";
import { pedidosDeRegraDoChat } from "@t3tools/client-runtime/state/joca-notificacoes";
import {
  permissionChoices,
  permissionNeedsConfirm,
  permissionRequestsForThread,
  permissionUnreadable,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type { EnvironmentId, JocaPermissionDecideInput, ThreadId } from "@t3tools/contracts";
import {
  type BotaoDoAviso,
  botaoPedeConfirmacao,
  botoesDoCartao,
  DECISOES_DO_BOTAO,
  notaDoChat,
  pedidoDoAviso,
  pedidoPorMostrar,
  semOPedidoInteiro,
} from "@t3tools/shared/jocaAvisos";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { ApprovalText } from "../../components/chat/ApprovalText";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import {
  avisarSeFalhou,
  decidirAvisoEm,
  type Resultado,
  useAvisosDaMaquina,
  usePodeDecidirAviso,
} from "../assistente/avisos/rpc";
import { leituraDaMaquinaAtom } from "../assistentes/dados";
import { rotuloDoBotao } from "../avisos/botoes";
import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import { ChatNote } from "./NotaDoChat";
import { useWholeRequest } from "./inteiro";
import { ShowWhole } from "./MostrarTudo";
import { permissionLabel } from "./rotulos";
import { decidePermission, useCanDecide, usePermissions } from "./rpc";

/** Sits above the composer. Draws nothing until this chat waits for the person's yes. */
export function JocaPermissionCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  return (
    <>
      <AssistantCard {...props} />
      <RuleCard {...props} />
    </>
  );
}

/** What an assistant asks for. */
function AssistantCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const permissions = usePermissions(props.environmentId);
  const canDecide = useCanDecide(props.environmentId);
  const assistants =
    useAtomValue(leituraDaMaquinaAtom(props.environmentId))?.snapshot?.assistants ?? [];
  const all = permissions.data?.requests ?? [];
  const now = useNowAfterDeadlines(all.map(({ expiresAt }) => Date.parse(expiresAt)));
  const requests = permissionRequestsForThread(all, assistants, props.threadId, now);
  const [request] = requests;
  const reading = useWholeRequest(props.environmentId, {
    requestId: request?.id ?? null,
    text: request?.description ?? "",
    hidden: request?.hidden,
  });
  if (request === undefined) return null;
  const label = permissionLabel(request.capability, request.target, messages);
  const action = label.charAt(0).toLowerCase() + label.slice(1);
  const name = assistants.find(({ id }) => id === request.assistantId)?.name ?? gt`The assistant`;
  const choices = {
    once: gt`Just this once`,
    chat: gt`Always allow in this chat`,
    always: gt`From now on`,
    decline: gt`No`,
  } satisfies Record<JocaPermissionDecideInput["decision"], string>;
  const decisions = permissionChoices(request, reading.shown);
  return (
    <RequestCard
      key={request.id}
      note={notaDoChat(request, decisions)}
      title={gt`${{ name }} wants to ${{ action }}`}
      reading={reading}
      unreadable={permissionUnreadable(request)}
      choices={decisions.map((decision) => ({
        id: decision,
        label: choices[decision],
        variant: decision === "once" ? "default" : decision !== "decline" ? "outline" : "ghost",
        confirm: permissionNeedsConfirm(request, decision),
      }))}
      canDecide={canDecide}
      waiting={requests.length - 1}
      onDecide={(decision) =>
        decidePermission(props.environmentId, {
          requestId: request.id,
          decision,
          ...reading.proof,
        })
      }
    />
  );
}

/** What the rules stopped in this chat, such as a push to the main branch: the bell's own request. */
function RuleCard(props: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) {
  const messages = useMessages();
  const canDecide = usePodeDecidirAviso(props.environmentId);
  const all = useAvisosDaMaquina(props.environmentId)?.notices ?? [];
  const now = useNowAfterDeadlines(
    all.flatMap(({ action, expiresAt }) =>
      action?.type === "rule" && expiresAt !== undefined ? [Date.parse(expiresAt)] : [],
    ),
  );
  const notices = pedidosDeRegraDoChat(all, props.threadId, now);
  const [notice] = notices;
  const reading = useWholeRequest(props.environmentId, {
    requestId: notice === undefined ? null : pedidoPorMostrar(notice),
    text: notice?.body ?? "",
    hidden: notice?.hidden,
  });
  if (notice === undefined) return null;
  const botoes = botoesDoCartao(notice, reading.shown);
  return (
    <RequestCard
      key={pedidoDoAviso(notice)}
      note={notaDoChat(notice, botoes)}
      title={notice.title}
      reading={reading}
      unreadable={semOPedidoInteiro(notice)}
      choices={botoes.map((botao) => ({
        id: botao,
        label: rotuloDoBotao(botao, messages),
        variant:
          botao === "chat"
            ? "outline"
            : DECISOES_DO_BOTAO[botao].decision === "approve"
              ? "default"
              : "ghost",
        confirm: botaoPedeConfirmacao(botao, notice),
      }))}
      canDecide={canDecide}
      waiting={notices.length - 1}
      onDecide={(botao: BotaoDoAviso, confirmed) =>
        decidirAvisoEm(props.environmentId, {
          id: notice.id,
          seen: pedidoDoAviso(notice),
          ...DECISOES_DO_BOTAO[botao],
          ...reading.proof,
          ...(confirmed ? { confirmed: true } : {}),
        })
      }
    />
  );
}

interface Choice<Id> {
  readonly id: Id;
  readonly label: string;
  readonly variant: "default" | "outline" | "ghost";
  /** Asked again before it is sent. */
  readonly confirm: boolean;
}

function RequestCard<Id extends string>(props: {
  readonly title: string;
  readonly reading: ReturnType<typeof useWholeRequest>;
  /** Nobody can be shown all of it, so `choices` has no yes. */
  readonly unreadable: boolean;
  readonly note: ReturnType<typeof notaDoChat>;
  readonly choices: ReadonlyArray<Choice<Id>>;
  readonly canDecide: boolean;
  readonly waiting: number;
  readonly onDecide: (id: Id, confirmed: boolean) => Promise<Resultado<unknown>>;
}) {
  const gt = useGT();
  const { canDecide, title, reading } = props;
  const [busy, setBusy] = useState(false);
  // The card is keyed by request, so a confirmation never carries over to another one.
  const [confirming, setConfirming] = useState<Choice<Id> | null>(null);

  const decide = async (id: Id, confirmed: boolean) => {
    setBusy(true);
    const result = await props.onDecide(id, confirmed);
    // Answered: the live list takes the card away, here and on every other device.
    if (!avisarSeFalhou(gt`Couldn't save your answer`, result)) {
      reading.again();
      setConfirming(null);
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={title}
      className="mb-2 flex flex-col gap-2 rounded-lg border border-border bg-card p-3 text-sm"
    >
      <p className="font-medium wrap-anywhere">{title}</p>
      {reading.text === "" ? null : <ApprovalText text={reading.text} />}
      {props.unreadable ? (
        <p className="text-muted-foreground text-xs">
          {gt`The whole request isn't here, so it can't be approved. Ask for it again in shorter steps.`}
        </p>
      ) : null}
      <ShowWhole reading={reading} disabled={busy || !canDecide} />
      <ChatNote note={props.note} />
      {confirming === null ? null : (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="text-muted-foreground text-xs">
            {gt`You chose: ${{ choice: confirming.label }}`}
          </span>
          <Button
            size="sm"
            disabled={busy || !canDecide}
            onClick={() => void decide(confirming.id, true)}
          >
            {gt`Confirm`}
          </Button>
        </div>
      )}
      {/* The first buttons keep their room, unseen, so "Confirm" never lands where one of them was. */}
      <div className="grid">
        <div
          className={cn(
            "col-start-1 row-start-1 flex flex-wrap items-center gap-2",
            confirming !== null && "invisible",
          )}
        >
          {props.choices.map((choice) => (
            <Button
              key={choice.id}
              size="sm"
              variant={choice.variant}
              disabled={busy || !canDecide}
              onClick={() =>
                choice.confirm ? setConfirming(choice) : void decide(choice.id, false)
              }
            >
              {choice.label}
            </Button>
          ))}
          {props.waiting === 0 ? null : (
            <span className="ms-auto text-muted-foreground text-xs tabular-nums">
              {gt`${{ count: props.waiting }} more waiting`}
            </span>
          )}
        </div>
        {confirming === null ? null : (
          <div className="col-start-1 row-start-1 flex items-end justify-end">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>
              {gt`Back`}
            </Button>
          </div>
        )}
      </div>
      {canDecide ? null : (
        <p className="text-muted-foreground text-xs">{gt`This device can't answer requests.`}</p>
      )}
    </section>
  );
}
