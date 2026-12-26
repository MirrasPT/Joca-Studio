import { skillLostWith, skillsToGive, skillTitle } from "@t3tools/client-runtime/state/joca-skills";
import type {
  AssistantId,
  EnvironmentId,
  JocaAssistantSkillsResult,
  JocaAssistantSkillsSetInput,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import type { Resultado } from "../assistente/avisos/rpc";
import { useExplicacoes } from "../skills/useExplicacoes";
import { EscolhaDeSkills, type SkillParaEscolher, useSkillsDaMaquina } from "./campos";
import { lerSkills, mudarSkills } from "./dados";

type Lidas = Resultado<JocaAssistantSkillsResult> | null;

/** The assistant's own skills, ticked, and the ones this machine has to give it. */
export function SkillsDoAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
  readonly bloqueado: boolean;
  readonly desligada: boolean;
}) {
  const gt = useGT();
  const { environmentId, assistantId, desligada } = props;
  const daMaquina = useSkillsDaMaquina(environmentId);
  const [lidas, setLidas] = useState<Lidas>(null);
  const dele = lidas?._tag === "Success" ? lidas.value.skills : [];
  const todas: ReadonlyArray<SkillParaEscolher> = [...dele, ...skillsToGive(dele, daMaquina)];
  const explicadas = useExplicacoes(environmentId, lidas === null ? [] : todas);
  const [aMudar, setAMudar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const [aRetirar, setARetirar] = useState<{
    readonly name: string;
    readonly perde: "changed" | "only-copy";
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the skills from the assistant's machine when the page opens and when the machine comes back
  useEffect(() => {
    if (desligada) return;
    let atual = true;
    void lerSkills(environmentId, assistantId).then((resultado) => {
      if (!atual) return;
      setLidas((anterior) =>
        resultado._tag === "Failure" && anterior?._tag === "Success" ? anterior : resultado,
      );
    });
    return () => {
      atual = false;
    };
  }, [environmentId, assistantId, desligada]);

  if (lidas === null) {
    return desligada ? (
      <p className="text-sm text-muted-foreground">
        <T>It shows up here when the machine is on.</T>
      </p>
    ) : (
      <Skeleton className="h-9 w-full" />
    );
  }
  if (lidas._tag === "Failure") {
    return (
      <div className="flex flex-col items-start gap-2 text-sm" role="alert">
        <p className="whitespace-pre-wrap text-muted-foreground">{lidas.error}</p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setLidas(null);
            void lerSkills(environmentId, assistantId).then(setLidas);
          }}
        >
          <T>Try again</T>
        </Button>
      </div>
    );
  }

  const mudar = async (mudanca: Omit<JocaAssistantSkillsSetInput, "assistantId">) => {
    setAMudar(true);
    setFalha(null);
    const resultado = await mudarSkills(environmentId, { assistantId, ...mudanca });
    setAMudar(false);
    if (resultado._tag === "Success") setLidas(resultado);
    else setFalha(resultado.error);
  };

  return (
    <div className="flex flex-col gap-2">
      {todas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No skills yet. The ones you install on this machine show up here.</T>
        </p>
      ) : (
        <EscolhaDeSkills
          skills={todas}
          explicadas={explicadas}
          escolhidas={new Set(dele.map(({ path }) => path))}
          disabled={props.bloqueado || aMudar}
          onChange={(path, escolhida) => {
            if (escolhida) return void mudar({ add: [path] });
            const skill = dele.find((candidata) => candidata.path === path);
            if (skill === undefined) return;
            const perde = skillLostWith(skill, daMaquina);
            if (perde === null) void mudar({ remove: [skill.name] });
            else setARetirar({ name: skill.name, perde });
          }}
        />
      )}
      {falha === null ? null : (
        <p role="alert" className="text-sm whitespace-pre-wrap text-destructive-foreground">
          {gt`The skill wasn't changed: ${{ reason: falha }}`}
        </p>
      )}
      <AlertDialog
        open={aRetirar !== null}
        onOpenChange={(aberto) => (aberto ? undefined : setARetirar(null))}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Delete the skill ${{ name: skillTitle(aRetirar?.name ?? "").title }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {aRetirar?.perde === "changed" ? (
                <T>
                  The assistant's copy may no longer be the same as the machine's. The copy is
                  deleted and the machine's stays.
                </T>
              ) : (
                <T>Only this assistant has it on this machine, so its files are deleted.</T>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (aRetirar !== null) void mudar({ remove: [aRetirar.name] });
                setARetirar(null);
              }}
            >
              <T>Delete</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>
  );
}
