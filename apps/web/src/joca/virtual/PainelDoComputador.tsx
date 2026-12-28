// Joca Studio — the Computer tab beside a chat: the screen of the assistant the chat answers to.
// Setting it up, the shared folders and removing it stay in Settings.
import { useAtomValue } from "@effect/atom-react";
import { jocaScreenEntries, jocaSize } from "@t3tools/client-runtime/state/joca-virtual";
import type { JocaVirtualStatus, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { MonitorIcon, Settings2Icon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { useEnvironmentQuery } from "../../state/query";
import { textDirection } from "../../textDirection";
import { avisarSeFalhou, correrEm, type Resultado } from "../assistente/avisos/rpc";
import { EstadoVazio } from "../panel/EstadoVazio";
import { useAssistenteDoChat } from "./computadorDoChat";
import { PRAZO_DO_ECRA_MS, virtualAtoms, virtualComandos } from "./dados";
import { BotaoDoControlo, CorpoDoEcra, QuemTemORato } from "./EcraAberto";

export function PainelDoComputador(props: {
  readonly chat: ScopedThreadRef;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const alvo = useAssistenteDoChat(props.chat);
  const environmentId = alvo?.environmentId ?? props.chat.environmentId;
  const estado = useEnvironmentQuery(
    alvo !== null && props.visible ? virtualAtoms.status({ environmentId, input: {} }) : null,
    m,
  );
  // What the dot on the tab reads, every 10 s by itself.
  const presenca = useEnvironmentQuery(
    alvo !== null && props.visible ? virtualAtoms.presence({ environmentId, input: {} }) : null,
  );
  const podeMontar = useAtomValue(virtualComandos.computer.permissionAtom(environmentId));
  const podeOperar = useAtomValue(virtualComandos.session.permissionAtom(environmentId));
  const [ocupado, setOcupado] = useState(false);
  const status = estado.data;

  if (alvo === null) {
    return (
      <EstadoVazio
        icon={MonitorIcon}
        titulo={gt`This chat has no assistant`}
        texto={gt`Each assistant has its own screen. Open one of its chats to see it.`}
      />
    );
  }
  const { assistant } = alvo;
  const nome = assistant.name;

  const mandar = async (titulo: string, pedido: () => Promise<Resultado<JocaVirtualStatus>>) => {
    setOcupado(true);
    const resultado = await pedido();
    setOcupado(false);
    estado.refresh();
    presenca.refresh();
    avisarSeFalhou(titulo, resultado);
  };
  const sessao = (action: "open" | "take" | "release" | "close", titulo: string) =>
    void mandar(titulo, () =>
      correrEm(
        environmentId,
        virtualComandos.session,
        { assistantId: assistant.id, action },
        PRAZO_DO_ECRA_MS,
      ),
    );
  const verDefinicoes = () =>
    void navigate({ to: "/settings/machines", hash: "assistants-computer" });

  if (status === null) {
    return estado.error ? (
      <EstadoVazio
        icon={MonitorIcon}
        titulo={gt`Couldn't read the computer`}
        texto={estado.error}
      />
    ) : (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (status.state === "unavailable") {
    return (
      <EstadoVazio
        icon={MonitorIcon}
        titulo={gt`This machine is missing something`}
        texto={gt`Settings say what it needs and how to install it.`}
      >
        <Button size="sm" variant="outline" onClick={verDefinicoes}>
          {gt`Open settings`}
        </Button>
      </EstadoVazio>
    );
  }

  if (status.state === "installing") {
    const percent = status.progress?.percent ?? null;
    return (
      <EstadoVazio
        icon={MonitorIcon}
        titulo={gt`Setting up…`}
        texto={
          <>
            {status.progress?.step === "packages"
              ? gt`Adding the browser.`
              : gt`Downloading the base system.`}{" "}
            {gt`You can carry on with the chat.`}
          </>
        }
      >
        <div
          role="progressbar"
          aria-label={gt`Setting up…`}
          aria-valuenow={percent ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 w-56 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-primary" style={{ width: `${percent ?? 0}%` }} />
        </div>
        {percent === null ? null : (
          <span className="text-muted-foreground text-xs tabular-nums">{percent}%</span>
        )}
      </EstadoVazio>
    );
  }

  if (status.state === "absent") {
    return (
      <EstadoVazio
        icon={MonitorIcon}
        titulo={status.error ? gt`The setup failed` : gt`The computer isn't set up yet`}
        texto={
          <>
            {status.error ? <span className="block text-destructive">{status.error}</span> : null}
            {gt`Each assistant gets a screen with a browser here, apart from your computer.`}{" "}
            {gt`Downloads about ${{ download: jocaSize(status.downloadBytes) }} and takes about ${{ disk: jocaSize(status.installedBytes) }} on disk.`}
          </>
        }
      >
        <Button
          size="sm"
          disabled={!podeMontar || ocupado}
          onClick={() =>
            void mandar(gt`Couldn't set up the computer`, () =>
              correrEm(
                environmentId,
                virtualComandos.computer,
                { action: "setup" },
                PRAZO_DO_ECRA_MS,
              ),
            )
          }
        >
          {status.error ? gt`Try again` : gt`Set up`}
        </Button>
      </EstadoVazio>
    );
  }

  const entry = jocaScreenEntries(status, [assistant])[0];
  if (entry === undefined || !entry.open) {
    return (
      <EstadoVazio
        icon={MonitorIcon}
        titulo={gt`Screen closed`}
        texto={gt`The computer turns on by itself when you open the screen of ${{ name: nome }}.`}
      >
        <Button
          size="sm"
          disabled={!podeOperar || ocupado || entry === undefined}
          onClick={() => sessao("open", gt`Couldn't open the screen`)}
        >
          {ocupado ? <Spinner size="xs" /> : null}
          {gt`Open screen`}
        </Button>
      </EstadoVazio>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-border border-b pr-1.5 pl-3">
        <h2 className="min-w-0 truncate font-medium text-xs" dir={textDirection(nome)}>
          {gt`Screen of ${{ name: nome }}`}
        </h2>
        {entry.inControl ? <Badge variant="info">{gt`You have it`}</Badge> : null}
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!podeOperar || ocupado}
            onClick={() => sessao("close", gt`Couldn't close the screen`)}
          >
            {gt`Close screen`}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Computer settings`}
            title={gt`Computer settings`}
            onClick={verDefinicoes}
          >
            <Settings2Icon />
          </Button>
        </span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <p className="text-muted-foreground text-xs leading-relaxed">
          <QuemTemORato inControl={entry.inControl} />
        </p>
        {props.visible ? (
          <CorpoDoEcra environmentId={environmentId} entry={entry} nome={nome} />
        ) : null}
        <div>
          <BotaoDoControlo
            inControl={entry.inControl}
            podeOperar={podeOperar}
            ocupado={ocupado}
            onAssumir={() => sessao("take", gt`Couldn't take control`)}
            onDevolver={() => sessao("release", gt`Couldn't give the screen back`)}
          />
        </div>
      </div>
    </div>
  );
}
