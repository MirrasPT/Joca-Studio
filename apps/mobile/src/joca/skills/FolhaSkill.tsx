/** From a link or a folder to an installed skill, showing first what it does and what it can reach. */
import {
  skillAccessLines,
  skillInstallKind,
  skillSourceFrom,
} from "@t3tools/client-runtime/state/joca-skills";
import type {
  EnvironmentId,
  JocaSkillPreview,
  JocaSkillPreviewResult,
  JocaSkillSource,
  JocaSkillsResult,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import type { Resultado } from "../avisos/rpc";
import { instalarSkill, verSkill } from "./rpc";

export function FolhaSkill(props: {
  readonly environmentId: EnvironmentId;
  /** Where to look at once, for a skill an assistant wrote. */
  readonly source?: JocaSkillSource;
  readonly onClose: () => void;
  readonly onInstalada: (skills: JocaSkillsResult) => void;
}) {
  const gt = useGT();
  const { environmentId, source } = props;
  const [texto, setTexto] = useState("");
  const [vista, setVista] = useState<JocaSkillPreviewResult | null>(null);
  const [aVer, setAVer] = useState(source !== undefined);
  const [aInstalar, setAInstalar] = useState<string | null>(null);
  const [instaladas, setInstaladas] = useState<ReadonlyArray<string>>([]);
  const [falha, setFalha] = useState<string | null>(null);

  const mostrar = (resultado: Resultado<JocaSkillPreviewResult>) => {
    setAVer(false);
    if (resultado._tag === "Success") setVista(resultado.value);
    else setFalha(resultado.error);
  };
  const mostrarPrimeira = useEffectEvent(mostrar);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine to read the skill when the sheet opens with one already chosen
  useEffect(() => {
    if (source === undefined) return;
    let atual = true;
    void verSkill(environmentId, source).then((resultado) => {
      if (atual) mostrarPrimeira(resultado);
    });
    return () => {
      atual = false;
    };
  }, [environmentId, source]);

  const instalar = async (previewId: string, name: string) => {
    setAInstalar(name);
    setFalha(null);
    const resultado = await instalarSkill(environmentId, { previewId, name });
    setAInstalar(null);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    props.onInstalada(resultado.value);
    if (vista?.skills.length === 1) props.onClose();
    else setInstaladas((antes) => [...antes, name]);
  };

  return (
    <Sheet
      title={vista === null ? gt`Add a skill` : gt`Before you install`}
      onClose={props.onClose}
      dismissDisabled={aInstalar !== null}
      fullHeight
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 20,
          paddingTop: 12,
          paddingBottom: 32,
          gap: 20,
        }}
      >
        <Text className="text-foreground-muted">
          {vista === null
            ? gt`You see what it does and what it can reach before anything is installed.`
            : gt`This was read from its files. Nothing in it ran, and nothing runs when you install it.`}
        </Text>
        {vista !== null || source !== undefined ? null : (
          <ListSection separated footer={gt`A folder is one on the computer.`}>
            <ListInputRow
              label={gt`Link or folder`}
              value={texto}
              onChangeText={setTexto}
              placeholder="https://github.com/…"
              keyboard="url"
              disabled={aVer}
            />
            <ListActionRow
              label={aVer ? gt`Reading it…` : gt`See what it does`}
              loading={aVer}
              disabled={texto.trim() === ""}
              onPress={() => {
                setAVer(true);
                setFalha(null);
                void verSkill(environmentId, skillSourceFrom(texto)).then(mostrar);
              }}
            />
          </ListSection>
        )}
        {source !== undefined && aVer ? (
          <Text className="text-foreground-muted">{gt`Reading it…`}</Text>
        ) : null}
        {falha === null ? null : (
          <Text className="text-danger-foreground" accessibilityRole="alert">
            {falha}
          </Text>
        )}
        {vista?.skills.map((skill) => (
          <Previsao
            key={skill.name}
            skill={skill}
            instalada={instaladas.includes(skill.name)}
            aInstalar={aInstalar === skill.name}
            disabled={aInstalar !== null}
            onInstalar={() => void instalar(vista.previewId, skill.name)}
          />
        ))}
      </SheetScrollView>
    </Sheet>
  );
}

function Previsao(props: {
  readonly skill: JocaSkillPreview;
  readonly instalada: boolean;
  readonly aInstalar: boolean;
  readonly disabled: boolean;
  readonly onInstalar: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [comTexto, setComTexto] = useState(false);
  const { skill } = props;
  const tipo = skillInstallKind(skill);
  return (
    <View className="gap-3 rounded-xl border border-border p-4">
      <Text className="font-t3-medium text-foreground">{skill.name}</Text>
      <Text className="text-foreground-muted">{skill.description}</Text>
      <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
        {gt`What it can reach`}
      </Text>
      {skillAccessLines(skill.access).map((linha) => (
        <Text
          key={messages(linha.text)}
          className={linha.danger ? "text-danger-foreground" : "text-foreground"}
        >
          {[messages(linha.text), linha.names.join(", ")].filter((parte) => parte !== "").join(" ")}
        </Text>
      ))}
      {comTexto ? (
        <Text textRole="footnote" selectable className="text-foreground-muted">
          {skill.excerpt}
        </Text>
      ) : (
        <Button
          label={gt`Read its text (${{ count: skill.files }} files)`}
          size="compact"
          onPress={() => setComTexto(true)}
        />
      )}
      {skill.unlisted ? (
        <Text className="text-foreground">
          {props.instalada
            ? gt`You already had a version of this skill on this computer. It was kept before installing.`
            : gt`You already have a version of this skill on this computer. It is kept before installing.`}
        </Text>
      ) : null}
      {skill.changed && !skill.unlisted && !props.instalada ? (
        <Text className="text-foreground">
          {gt`You changed this skill. Updating puts the new one in its place; yours is kept, and you can go back to it.`}
        </Text>
      ) : null}
      {tipo === null ? (
        <Text className="text-foreground">
          {gt`You already have a skill of your own with this name. The app doesn't write over it.`}
        </Text>
      ) : props.instalada ? (
        <Text className="text-foreground-muted">{gt`Installed`}</Text>
      ) : (
        <Button
          label={props.aInstalar ? gt`Installing…` : tipo === "update" ? gt`Update` : gt`Install`}
          tone="primary"
          disabled={props.disabled}
          onPress={props.onInstalar}
        />
      )}
    </View>
  );
}
