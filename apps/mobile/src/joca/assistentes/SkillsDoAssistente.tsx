import type {
  AssistantId,
  EnvironmentId,
  JocaAssistantSkillsResult,
  JocaAssistantSkillsSetInput,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { Resultado } from "../avisos/rpc";
import { EscolhaDeSkills, type SkillParaEscolher, useSkillsDaMaquina } from "./campos";
import { lerSkills, mudarSkills } from "./dados";

/** The assistant's own skills, on, and the ones this machine has to give it. */
export function SkillsDoAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
  readonly bloqueado: boolean;
  readonly desligada: boolean;
}) {
  const gt = useGT();
  const { environmentId, assistantId, desligada } = props;
  const daMaquina = useSkillsDaMaquina(environmentId);
  const [lidas, setLidas] = useState<Resultado<JocaAssistantSkillsResult> | null>(null);
  const [aMudar, setAMudar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);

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
    return (
      <Text className="text-sm text-foreground-muted">
        {desligada ? gt`It shows up here when the machine is on.` : gt`Loading…`}
      </Text>
    );
  }
  if (lidas._tag === "Failure") {
    return (
      <View className="gap-2">
        <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
          {lidas.error}
        </Text>
        <Button
          label={gt`Try again`}
          onPress={() => {
            setLidas(null);
            void lerSkills(environmentId, assistantId).then(setLidas);
          }}
        />
      </View>
    );
  }

  const dele = lidas.value.skills;
  const nomes = new Set(dele.map(({ name }) => name));
  const todas: ReadonlyArray<SkillParaEscolher> = [
    ...dele,
    ...daMaquina.filter(({ name }) => !nomes.has(name)),
  ];
  const mudar = async (mudanca: Omit<JocaAssistantSkillsSetInput, "assistantId">) => {
    setAMudar(true);
    setFalha(null);
    const resultado = await mudarSkills(environmentId, { assistantId, ...mudanca });
    setAMudar(false);
    if (resultado._tag === "Success") setLidas(resultado);
    else setFalha(resultado.error);
  };

  if (todas.length === 0) {
    return (
      <Text className="text-sm text-foreground-muted">
        {gt`No skills yet. The ones you install on this machine show up here.`}
      </Text>
    );
  }
  return (
    <EscolhaDeSkills
      skills={todas}
      escolhidas={new Set(dele.map(({ path }) => path))}
      disabled={props.bloqueado || aMudar}
      problem={falha === null ? undefined : gt`The skill wasn't changed: ${{ reason: falha }}`}
      onChange={(path, escolhida) => {
        if (escolhida) return void mudar({ add: [path] });
        const name = dele.find((skill) => skill.path === path)?.name;
        if (name === undefined) return;
        // Taking it away erases the assistant's copy: with no other on the machine, that is all of it.
        if (daMaquina.some((skill) => skill.name === name)) return void mudar({ remove: [name] });
        void Dialog.confirm({
          title: gt`Delete the skill ${{ name }}?`,
          message: gt`Only this assistant has it on this machine, so its files are deleted.`,
          confirmText: gt`Delete`,
          destructive: true,
          onConfirm: () => void mudar({ remove: [name] }),
        });
      }}
    />
  );
}
