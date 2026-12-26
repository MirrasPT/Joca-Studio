// Joca Studio — por cima da caixa de escrever: este chat está à espera da máquina do cofre. Lê os avisos do
// servidor do próprio chat, porque a casa do JOCA pode ser a máquina que está desligada.
import { vaultWaitOf } from "@t3tools/client-runtime/state/joca-cofre";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { useEnvironmentQueryData } from "~/state/query";

import { avisarSeFalhou, avisosAoVivo, decidirAvisoEm } from "../assistente/avisos/rpc";

export function EsperaDoCofre({ threadRef }: { readonly threadRef: ScopedThreadRef | null }) {
  const gt = useGT();
  const [aParar, setAParar] = useState(false);
  const avisos = useEnvironmentQueryData(
    threadRef === null ? null : avisosAoVivo({ environmentId: threadRef.environmentId, input: {} }),
  );
  const espera = threadRef === null ? null : vaultWaitOf(avisos?.notices, threadRef.threadId);
  if (threadRef === null || espera === null) return null;
  const parar = async () => {
    setAParar(true);
    const resultado = await decidirAvisoEm(threadRef.environmentId, {
      id: espera.id,
      seen: espera.seen,
      decision: "decline",
    });
    setAParar(false);
    avisarSeFalhou(gt`Couldn't save the change`, resultado);
  };
  return (
    <div
      role="status"
      className="mx-auto mb-2 flex w-full max-w-(--chat-content-max-width) flex-wrap items-center gap-2 rounded-2xl bg-secondary py-2 ps-4 pe-2 text-sm"
    >
      <div className="min-w-0 flex-1">
        <p className="wrap-anywhere">{gt`Waiting for ${{ name: espera.machine }}`}</p>
        <p className="text-muted-foreground">
          {gt`The vault is there. Turn that machine on and open Joca Studio: this chat goes on by itself.`}
        </p>
      </div>
      <Button size="sm" variant="ghost" disabled={aParar} onClick={() => void parar()}>
        {gt`Stop waiting`}
      </Button>
    </div>
  );
}
