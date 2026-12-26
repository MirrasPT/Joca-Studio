import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { environmentSummaries } from "../../state/presentation";
import { leituraDaMaquinaAtom, usePodeGerir } from "./dados";
import { useImportacao } from "./useImportacao";

interface PorTrazer {
  readonly environmentId: EnvironmentId;
  readonly maquina: string;
  readonly motivo: string | null;
  /** Set when it is in the list already, but something it had did not come. */
  readonly nome: string | null;
  /** Null until the copy is whole. */
  readonly copia: string | null;
  /** Its folder is gone and there is no whole copy: trying again finds nothing. */
  readonly semPasta: boolean;
}

/** The machines where the assistant from before did not come along, or not with all it had. */
const porTrazerAtom = Atom.make((get): ReadonlyArray<PorTrazer> => {
  const ligadas = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
  return get(environmentSummaries.identitiesAtom).flatMap(({ environmentId, label }) => {
    if (!ligadas.has(environmentId)) return [];
    const retrato = get(leituraDaMaquinaAtom(environmentId))?.snapshot;
    const importacao = retrato?.import;
    if (!importacao || importacao.step === "done") return [];
    const nome = retrato.assistants.find(({ id }) => id === importacao.assistantId)?.name ?? null;
    // What the last check finds is on its page: trying again does not always bring it back.
    if (nome !== null && (importacao.error === null || importacao.step === "verify")) return [];
    return {
      environmentId,
      maquina: label,
      motivo: importacao.error,
      nome,
      copia:
        importacao.step === "backup" || importacao.canEnd === "leave"
          ? null
          : (importacao.copyFolder ?? null),
      semPasta: importacao.canEnd === "leave",
    };
  });
}).pipe(Atom.withLabel("joca:assistentes:por-trazer"));

/** Says that the assistant from before is still missing, why, and lets the person try again. */
export function JocaPorTrazer() {
  const porTrazer = useAtomValue(porTrazerAtom);
  return porTrazer.map((item) => <Cartao key={item.environmentId} item={item} />);
}

function Cartao({ item }: { readonly item: PorTrazer }) {
  const gt = useGT();
  const podeGerir = usePodeGerir(item.environmentId);
  const { aPedir, falha, pedir } = useImportacao(item.environmentId);
  return (
    <div
      role="alert"
      className="mb-2 flex flex-col items-start gap-2 rounded-md border border-border p-3 text-sm"
    >
      <p className="font-medium">
        {item.nome === null
          ? gt`The assistant from before hasn't come along yet`
          : gt`${{ name: item.nome }} came without everything it had`}
      </p>
      <p className="text-xs text-muted-foreground">
        {falha ?? item.motivo ?? gt`It stopped halfway.`}
      </p>
      <p className="text-xs text-muted-foreground">
        {item.semPasta
          ? gt`There is no copy to put it back from. If you put the folder back on ${{ machine: item.maquina }}, try again.`
          : gt`Nothing was deleted. What it knows about you is still on ${{ machine: item.maquina }}.`}
      </p>
      {item.copia === null ? null : (
        <p className="text-xs text-muted-foreground">
          <T>There is also a copy here:</T>{" "}
          <code className="break-all select-all">{item.copia}</code>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={!podeGerir || aPedir !== null}
          onClick={() => void pedir("check")}
        >
          {aPedir === "check" ? <Spinner /> : null}
          <T>Try again</T>
        </Button>
        {item.semPasta ? (
          <Button
            size="sm"
            variant="ghost"
            disabled={!podeGerir || aPedir !== null}
            onClick={() => void pedir("leave")}
          >
            {aPedir === "leave" ? <Spinner /> : null}
            <T>Go on without it</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
