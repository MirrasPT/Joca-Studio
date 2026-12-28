import { pedidosDeRegraDoChat } from "@t3tools/client-runtime/state/joca-notificacoes";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  type BotaoDoAviso,
  botaoPedeConfirmacao,
  botoesDoCartao,
  DECISOES_DO_BOTAO,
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
import { useWholeRequest } from "./inteiro";
import { ShowWhole } from "./MostrarTudo";

interface InChat {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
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
export const useChatAsks = (props: InChat): boolean => useRuleRequests(props).length > 0;

/** Sits above the composer. Draws nothing until this chat wants to use the vault. */
export function JocaPermissionCard(props: InChat) {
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
  return (
    <RequestCard
      key={pedidoDoAviso(notice)}
      title={notice.title}
      reading={reading}
      unreadable={semOPedidoInteiro(notice)}
      choices={botoesDoCartao(notice, reading.shown).map((botao) => ({
        id: botao,
        label: rotuloDoBotao(botao, messages),
        tone: DECISOES_DO_BOTAO[botao].decision === "approve" ? "primary" : "text",
        confirm: botaoPedeConfirmacao(botao, notice),
      }))}
      canDecide={canDecide}
      waiting={notices.length - 1}
      onDecide={(botao, confirmed) =>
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

interface Choice {
  readonly id: BotaoDoAviso;
  readonly label: string;
  readonly tone: "primary" | "text";
  /** Asked again before it is sent. */
  readonly confirm: boolean;
}

function RequestCard(props: {
  readonly title: string;
  readonly reading: ReturnType<typeof useWholeRequest>;
  /** Nobody can be shown all of it, so `choices` has no yes. */
  readonly unreadable: boolean;
  readonly choices: ReadonlyArray<Choice>;
  readonly canDecide: boolean;
  readonly waiting: number;
  readonly onDecide: (id: BotaoDoAviso, confirmed: boolean) => Promise<Resultado<unknown>>;
}) {
  const gt = useGT();
  const { canDecide, title, reading } = props;
  const [busy, setBusy] = useState(false);
  // The card is keyed by request, so a confirmation never carries over to another one.
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Choice | null>(null);

  const decide = async (id: BotaoDoAviso, confirmed: boolean) => {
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
