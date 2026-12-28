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
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ApprovalText } from "../../features/threads/PendingApprovalCard";
import { cn } from "../../lib/cn";
import { useNowAfterDeadlines } from "../../lib/clock";
import { rotuloDoBotao } from "../avisos/botoes";
import { decidirAviso, type Resultado, useAvisosDoJoca, usePodeDecidirAviso } from "../avisos/rpc";
import { ChatNote } from "./NotaDoChat";
import { useWholeRequest } from "./inteiro";
import { ShowWhole } from "./MostrarTudo";
import { permissionLabel } from "./rotulos";
import { decidePermission, useAssistants, useCanDecide, usePermissions } from "./rpc";

interface InChat {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}

function useAssistantRequests({ environmentId, threadId }: InChat) {
  const all = usePermissions(environmentId).data?.requests ?? [];
  const assistants = useAssistants(environmentId).data?.assistants ?? [];
  const now = useNowAfterDeadlines(all.map(({ expiresAt }) => Date.parse(expiresAt)));
  return { assistants, requests: permissionRequestsForThread(all, assistants, threadId, now) };
}

function useRuleRequests({ environmentId, threadId }: InChat) {
  const all = useAvisosDoJoca(environmentId).data?.notices ?? [];
  const now = useNowAfterDeadlines(
    all.flatMap(({ action, expiresAt }) =>
      action?.type === "rule" && expiresAt !== undefined ? [Date.parse(expiresAt)] : [],
    ),
  );
  return pedidosDeRegraDoChat(all, threadId, now);
}

/** Whether this chat waits for the person's yes. */
export function useChatAsks(props: InChat): boolean {
  const { requests } = useAssistantRequests(props);
  return useRuleRequests(props).length > 0 || requests.length > 0;
}

/** Sits above the composer. Draws nothing until this chat waits for the person's yes. */
export function JocaPermissionCard(props: InChat) {
  return (
    <>
      <AssistantCard {...props} />
      <RuleCard {...props} />
    </>
  );
}

/** What an assistant asks for. */
function AssistantCard(props: InChat) {
  const gt = useGT();
  const messages = useMessages();
  const canDecide = useCanDecide(props.environmentId);
  const { assistants, requests } = useAssistantRequests(props);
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
        tone: decision === "once" ? "primary" : decision !== "decline" ? "secondary" : "text",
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
function RuleCard(props: InChat) {
  const messages = useMessages();
  const canDecide = usePodeDecidirAviso(props.environmentId);
  const notices = useRuleRequests(props);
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
        tone:
          botao === "chat"
            ? "secondary"
            : DECISOES_DO_BOTAO[botao].decision === "approve"
              ? "primary"
              : "text",
        confirm: botaoPedeConfirmacao(botao, notice),
      }))}
      canDecide={canDecide}
      waiting={notices.length - 1}
      onDecide={(botao: BotaoDoAviso, confirmed) =>
        decidirAviso(props.environmentId, {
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
  readonly tone: "primary" | "secondary" | "text";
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
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Choice<Id> | null>(null);

  const decide = async (id: Id, confirmed: boolean) => {
    setBusy(true);
    setError(null);
    const result = await props.onDecide(id, confirmed);
    // Answered: the live list takes the card away, here and on every other device.
    if (result._tag === "Failure") {
      reading.again();
      setError(`${gt`Couldn't save your answer`}: ${result.error}`);
      setConfirming(null);
      setBusy(false);
    }
  };

  return (
    <View className="gap-2 rounded-xl border border-border bg-card p-3">
      <Text className="text-sm font-t3-medium text-foreground" accessibilityLiveRegion="polite">
        {title}
      </Text>
      {reading.text === "" ? null : <ApprovalText text={reading.text} />}
      {props.unreadable ? (
        <Text className="text-xs text-foreground-muted">
          {gt`The whole request isn't here, so it can't be approved. Ask for it again in shorter steps.`}
        </Text>
      ) : null}
      <ShowWhole reading={reading} disabled={busy || !canDecide} />
      <ChatNote note={props.note} />
      {error === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {error}
        </Text>
      )}
      {confirming === null ? null : (
        <View className="items-end gap-2">
          <Text className="text-xs text-foreground-muted">
            {gt`You chose: ${{ choice: confirming.label }}`}
          </Text>
          <Button
            label={gt`Confirm`}
            tone="primary"
            disabled={busy || !canDecide}
            onPress={() => void decide(confirming.id, true)}
          />
        </View>
      )}
      {/* The first buttons keep their room, unseen, so "Confirm" never lands where one of them was. */}
      <View>
        <View
          className={cn(
            "flex-row flex-wrap items-center gap-2",
            confirming !== null && "opacity-0",
          )}
          pointerEvents={confirming === null ? "auto" : "none"}
          accessibilityElementsHidden={confirming !== null}
          importantForAccessibility={confirming === null ? "auto" : "no-hide-descendants"}
        >
          {props.choices.map((choice) => (
            <Button
              key={choice.id}
              label={choice.label}
              tone={choice.tone}
              disabled={busy || !canDecide}
              onPress={() =>
                choice.confirm ? setConfirming(choice) : void decide(choice.id, false)
              }
            />
          ))}
        </View>
        {confirming === null ? null : (
          <View className="absolute inset-0 items-end justify-end">
            <Button
              label={gt`Back`}
              tone="text"
              disabled={busy}
              onPress={() => setConfirming(null)}
            />
          </View>
        )}
      </View>
      {props.waiting === 0 ? null : (
        <Text className="text-xs text-foreground-muted">
          {gt`${{ count: props.waiting }} more waiting`}
        </Text>
      )}
      {canDecide ? null : (
        <Text className="text-xs text-foreground-muted">
          {gt`This device can't answer requests.`}
        </Text>
      )}
    </View>
  );
}
