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
import { rotuloDoBotao } from "../avisos/botoes";
import { useNowAfterDeadlines } from "~/hooks/useDeadline";
import { useWholeRequest } from "./inteiro";
import { ShowWhole } from "./MostrarTudo";

/** Sits above the composer. Draws nothing until this chat wants to use the vault. */
export function JocaPermissionCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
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
  return (
    <RequestCard
      key={pedidoDoAviso(notice)}
      title={notice.title}
      reading={reading}
      unreadable={semOPedidoInteiro(notice)}
      choices={botoesDoCartao(notice, reading.shown).map((botao) => ({
        id: botao,
        label: rotuloDoBotao(botao, messages),
        variant: DECISOES_DO_BOTAO[botao].decision === "approve" ? "default" : "ghost",
        confirm: botaoPedeConfirmacao(botao, notice),
      }))}
      canDecide={canDecide}
      waiting={notices.length - 1}
      onDecide={(botao, confirmed) =>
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

interface Choice {
  readonly id: BotaoDoAviso;
  readonly label: string;
  readonly variant: "default" | "ghost";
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
  const [confirming, setConfirming] = useState<Choice | null>(null);

  const decide = async (id: BotaoDoAviso, confirmed: boolean) => {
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
