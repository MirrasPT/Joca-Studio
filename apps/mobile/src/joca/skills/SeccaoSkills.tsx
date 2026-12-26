/** Every skill on the home machine in plain words: switch, delete, add, or have an assistant write one. */
import { useAtomValue } from "@effect/atom-react";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import {
  skillMatches,
  type SkillOnMachine,
  SKILLS_WITH_SEARCH,
  skillsOnMachine,
  skillsToExplain,
  skillTitle,
} from "@t3tools/client-runtime/state/joca-skills";
import type {
  EnvironmentId,
  JocaSkillDraft,
  JocaSkillRemoveInput,
  JocaSkillsExplainInput,
  JocaSkillSource,
  JocaSkillsResult,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useLocale } from "gt-react-native";
import { useEffect, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useServerConfigs } from "../../state/entities";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { serverEnvironment } from "../../state/server";
import { formatarQuando } from "../avisos/logica";
import type { Resultado } from "../avisos/rpc";
import { useAssistentes } from "../rotinas/assistentes";
import { FolhaPedir } from "./FolhaPedir";
import { FolhaSkill } from "./FolhaSkill";
import {
  aLerSkillsDaPasta,
  apagarSkill,
  explicarSkills,
  lerSkillsDaApp,
  ligarSkill,
  voltarSkill,
} from "./rpc";

/** The page is part of a longer one, so it opens on the first few. */
const PRIMEIRAS = 8;
const FOLHA = { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 32, gap: 20 };
const SEM_PASTA = Atom.make(false);

export function SeccaoSkills({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const lingua = useLocale().startsWith("pt") ? "pt" : "en";
  const selectDetail = useSelectWorkspaceDetail();
  const config = useServerConfigs().get(environmentId);
  const podeMudar = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const { assistentes } = useAssistentes(environmentId);
  const [lidas, setLidas] = useState<Resultado<JocaSkillsResult> | null>(null);
  const [explicadas, setExplicadas] = useState<Readonly<Record<string, string>>>({});
  const [todas, setTodas] = useState(false);
  const [procura, setProcura] = useState("");
  const [aJuntar, setAJuntar] = useState<{ readonly source?: JocaSkillSource } | null>(null);
  const [aPedir, setAPedir] = useState(false);
  const [aVer, setAVer] = useState<"versoes" | "apagar" | { readonly apagada: string } | null>(
    null,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the app installed from the machine when the screen opens
  useEffect(() => {
    let atual = true;
    void lerSkillsDaApp(environmentId).then((resultado) => {
      if (atual) setLidas(resultado);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  const { installed, drafts, removed } =
    lidas?._tag === "Success" ? lidas.value : { installed: [], drafts: [], removed: [] };
  const disabled = config?.settings.disabledSkills ?? [];
  // The folder of chats without a project: what the "/" menu offers there is the person's own.
  const pasta = config?.scratchWorkspaceRoot ?? null;
  const aLer = useAtomValue(
    pasta === null ? SEM_PASTA : aLerSkillsDaPasta({ environmentId, cwd: pasta }),
  );
  const skills = skillsOnMachine(
    (config?.providers ?? []).map((provider) => ({
      skills: resolveProviderSkillsForCwd(provider, pasta),
    })),
    installed,
    disabled,
  );
  // As text, so that only a change in the skills asks again.
  const porExplicar = JSON.stringify(skillsToExplain(lidas === null || aLer ? [] : skills));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine for the plain words, which it keeps, when the list of skills changes
  useEffect(() => {
    const pedido = JSON.parse(porExplicar) as JocaSkillsExplainInput["skills"];
    if (pedido.length === 0) return;
    let atual = true;
    void explicarSkills(environmentId, { language: lingua, skills: pedido }).then((resultado) => {
      // Without them each skill keeps its author's words.
      if (atual && resultado._tag === "Success") setExplicadas(resultado.value.explanations);
    });
    return () => {
      atual = false;
    };
  }, [environmentId, lingua, porExplicar]);

  const apagar = (input: JocaSkillRemoveInput) =>
    void Dialog.confirm({
      title: gt`Delete the skill ${{ name: input.name }}?`,
      message:
        input.forget === true
          ? gt`Its earlier versions are deleted too. This can't be undone.`
          : input.draftOf === undefined
            ? gt`It is removed from this machine for every agent. Assistants you gave it to keep their copy. You can bring it back from this page, with any changes you made.`
            : gt`What the assistant wrote is deleted from its folder.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () =>
        void apagarSkill(environmentId, input).then((resultado) => {
          if (resultado._tag === "Success") setLidas(resultado);
          else Dialog.alert(gt`The skill is still there`, resultado.error);
        }),
    });
  const mudar = async (skill: SkillOnMachine, ligada: boolean) => {
    const resultado = await ligarSkill(environmentId, skill.name, ligada);
    if (resultado._tag === "Failure") Dialog.alert(gt`Couldn't save the change`, resultado.error);
  };
  const mostrar = (resultado: Resultado<JocaSkillsResult>) => {
    setAVer(null);
    if (resultado._tag === "Success") setLidas(resultado);
    else Dialog.alert(gt`Couldn't save the change`, resultado.error);
  };
  const abrirRascunho = (draft: JocaSkillDraft) =>
    Dialog.alert(draft.name, draft.description, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Delete`,
        style: "destructive",
        onPress: () => apagar({ name: draft.name, draftOf: draft.assistantId }),
      },
      {
        text: gt`See and install`,
        onPress: () => setAJuntar({ source: { type: "folder", path: draft.path } }),
      },
    ]);

  const daApp = skills.filter(({ fromApp }) => fromApp);
  const encontradas = skills.filter(({ name, description }) =>
    skillMatches(procura, name, description, explicadas[name] ?? ""),
  );
  const comVersoes = daApp.filter(({ previous }) => previous.length > 0);
  const visiveis = todas ? encontradas : encontradas.slice(0, PRIMEIRAS);
  const nomeDe = (name: string) => {
    const { title, plugin } = skillTitle(name);
    return plugin === null ? title : `${title} · ${plugin}`;
  };
  return (
    <>
      <ListSection
        title={gt`Skills`}
        separated
        problem={lidas?._tag === "Failure" ? lidas.error : undefined}
        footer={gt`Things your agents know how to do. One that is off is not given to any agent on this machine; its files stay as they are.`}
      >
        {drafts.map((draft) => (
          <ListRow
            key={`${draft.assistantId}:${draft.name}`}
            label={draft.name}
            description={gt`${{ name: draft.assistantName }} wrote it. It does nothing until you install it.`}
            disabled={!podeMudar}
            onPress={() => abrirRascunho(draft)}
          />
        ))}
        {skills.length < SKILLS_WITH_SEARCH ? null : (
          <ListInputRow
            accessibilityLabel={gt`Find a skill`}
            placeholder={gt`Find a skill`}
            value={procura}
            onChangeText={setProcura}
            keyboard="verbatim"
          />
        )}
        {skills.length > 0 && encontradas.length === 0 ? (
          <ListActionRow
            label={gt`No skill like that. Clear the search`}
            onPress={() => setProcura("")}
          />
        ) : null}
        {visiveis.map((skill) => (
          <ListToggleRow
            key={skill.name}
            label={nomeDe(skill.name)}
            description={[
              skill.changed ? gt`Changed by you` : "",
              explicadas[skill.name] ?? skill.description,
            ]
              .filter((parte) => parte !== "")
              .join("\n")}
            value={skill.on}
            disabled={!podeMudar}
            onValueChange={(ligada) => void mudar(skill, ligada)}
          />
        ))}
        {todas || encontradas.length <= PRIMEIRAS ? null : (
          <ListActionRow
            label={gt`Show all ${{ count: encontradas.length }}`}
            onPress={() => setTodas(true)}
          />
        )}
        <ListActionRow
          label={gt`Add a skill`}
          disabled={!podeMudar}
          onPress={() => setAJuntar({})}
        />
        {assistentes.length === 0 ? null : (
          <ListActionRow
            label={gt`Have one written`}
            disabled={!podeMudar}
            onPress={() => setAPedir(true)}
          />
        )}
        {comVersoes.length === 0 ? null : (
          <ListActionRow
            label={gt`Earlier versions`}
            disabled={!podeMudar}
            onPress={() => setAVer("versoes")}
          />
        )}
        {removed.map(({ name }) => (
          <ListRow
            key={`-${name}`}
            label={nomeDe(name)}
            description={gt`You deleted it. It is kept here in case you want it back.`}
            disabled={!podeMudar}
            onPress={() => setAVer({ apagada: name })}
          />
        ))}
        {daApp.length === 0 ? null : (
          <ListActionRow
            label={gt`Delete a skill`}
            description={gt`Only the ones the app installed.`}
            tone="danger"
            disabled={!podeMudar}
            onPress={() => setAVer("apagar")}
          />
        )}
      </ListSection>
      {aVer === null ? null : (
        <Sheet
          title={
            aVer === "apagar"
              ? gt`Delete a skill`
              : aVer === "versoes"
                ? gt`Earlier versions`
                : nomeDe(aVer.apagada)
          }
          onClose={() => setAVer(null)}
        >
          <SheetScrollView contentContainerStyle={FOLHA}>
            {aVer === "apagar" ? (
              <ListSection separated>
                {daApp.map(({ name }) => (
                  <ListRow
                    key={name}
                    label={nomeDe(name)}
                    onPress={() => {
                      setAVer(null);
                      apagar({ name });
                    }}
                  />
                ))}
              </ListSection>
            ) : (
              (aVer === "versoes"
                ? comVersoes
                : removed.filter(({ name }) => name === aVer.apagada)
              ).map(({ name, previous }) => (
                <ListSection key={name} title={nomeDe(name)} separated>
                  {previous.map(({ id, at, changed }) => (
                    <ListRow
                      key={id}
                      label={gt`Go back to ${{ when: formatarQuando(at) }}`}
                      description={changed ? gt`With your changes` : undefined}
                      onPress={() =>
                        void voltarSkill(environmentId, { name, versionId: id }).then(mostrar)
                      }
                    />
                  ))}
                  {aVer === "versoes" ? null : (
                    <ListActionRow
                      label={gt`Delete for good`}
                      tone="danger"
                      onPress={() => {
                        setAVer(null);
                        apagar({ name, forget: true });
                      }}
                    />
                  )}
                </ListSection>
              ))
            )}
          </SheetScrollView>
        </Sheet>
      )}
      {aJuntar === null ? null : (
        <FolhaSkill
          environmentId={environmentId}
          {...aJuntar}
          onClose={() => setAJuntar(null)}
          onInstalada={(value) => setLidas({ _tag: "Success", value })}
        />
      )}
      {aPedir ? (
        <FolhaPedir
          environmentId={environmentId}
          assistentes={assistentes}
          onClose={() => setAPedir(false)}
          onPedida={(threadId) => {
            setAPedir(false);
            selectDetail({ name: "Thread", params: { environmentId, threadId } });
          }}
        />
      ) : null}
    </>
  );
}
