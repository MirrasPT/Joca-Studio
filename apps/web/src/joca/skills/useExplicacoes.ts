import { skillsToExplain } from "@t3tools/client-runtime/state/joca-skills";
import type { EnvironmentId, JocaSkillsExplainInput } from "@t3tools/contracts";
import { useLocale } from "gt-react";
import { useEffect, useState } from "react";

import { explicarSkills } from "./rpc";

/** What each skill does, in the person's language, by name. Without it, the author's words stay. */
export function useExplicacoes(
  environmentId: EnvironmentId,
  skills: ReadonlyArray<{ readonly name: string; readonly description: string }>,
): Readonly<Record<string, string>> {
  const lingua = useLocale().startsWith("pt") ? "pt" : "en";
  const [explicadas, setExplicadas] = useState<Readonly<Record<string, string>>>({});
  // As text, so that only a change in the skills asks again.
  const porExplicar = JSON.stringify(skillsToExplain(skills));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for the plain words, which it keeps, when the list of skills changes
  useEffect(() => {
    const pedido = JSON.parse(porExplicar) as JocaSkillsExplainInput["skills"];
    if (pedido.length === 0) return;
    let atual = true;
    void explicarSkills(environmentId, { language: lingua, skills: pedido }).then((resultado) => {
      if (atual && resultado._tag === "Success") setExplicadas(resultado.value.explanations);
    });
    return () => {
      atual = false;
    };
  }, [environmentId, lingua, porExplicar]);
  return explicadas;
}
