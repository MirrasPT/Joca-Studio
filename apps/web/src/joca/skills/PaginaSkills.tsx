/** Every skill on a machine in plain words: switch, delete, add, or have an assistant write one. */
import { useAtomValue } from "@effect/atom-react";
import { resolveProviderSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import {
  skillMatches,
  type SkillOnMachine,
  SKILLS_WITH_SEARCH,
  skillsOnMachine,
  skillTitle,
} from "@t3tools/client-runtime/state/joca-skills";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type JocaSkillDraft,
  type JocaSkillRemoveInput,
  type JocaSkillsResult,
  type JocaSkillVersion,
  type JocaSkillSource,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import {
  SettingsLoadingNotice,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import { useOptionalSettingsScope } from "../../components/settings/SettingsScopeContext";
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
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { Resultado } from "../assistente/avisos/rpc";
import { useListaDosAssistentes } from "../assistentes/dados";
import { JuntarSkill } from "./JuntarSkill";
import { PedirSkill } from "./PedirSkill";
import { aLerSkillsDaPasta, apagarSkill, lerSkillsDaApp, ligarSkill, voltarSkill } from "./rpc";
import { useExplicacoes } from "./useExplicacoes";
import { VersoesDaSkill } from "./VersoesDaSkill";
import { textoDoEcra } from "~/joca/i18n/texto";

const SEM_PASTA = Atom.make(false);

export function PaginaSkills() {
  const gt = useGT();
  const scope = useOptionalSettingsScope();
  const local = useAtomValue(localEnvironmentIdAtom);
  const environmentId =
    scope?.environment?.connection.phase === "connected" ? scope.environment.environmentId : local;
  return environmentId === null ? (
    <SettingsSection id="joca-skills" title={gt`Skills`}>
      <SettingsRow title={gt`No server is connected.`} />
    </SettingsSection>
  ) : (
    <Ligada key={environmentId} environmentId={environmentId} />
  );
}

function Ligada({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const disabled = useEnvironmentSettings(environmentId, (s) => s.disabledSkills);
  const podeMudar = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const { assistentes } = useListaDosAssistentes();
  const [lidas, setLidas] = useState<Resultado<JocaSkillsResult> | null>(null);
  const [procura, setProcura] = useState("");
  const [aJuntar, setAJuntar] = useState<{ readonly source?: JocaSkillSource } | null>(null);
  const [aPedir, setAPedir] = useState(false);
  const [aApagar, setAApagar] = useState<JocaSkillRemoveInput | null>(null);
  const [aVoltar, setAVoltar] = useState<{
    readonly name: string;
    readonly versoes: ReadonlyArray<JocaSkillVersion>;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads what the app installed from the server when the page opens
  useEffect(() => {
    let atual = true;
    void lerSkillsDaApp(environmentId).then((resultado) => {
      if (atual) setLidas(resultado);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  // The folder of chats without a project: what the "/" menu offers there is the person's own.
  const pasta = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.scratchWorkspaceRoot ?? null,
  );
  const aLer = useAtomValue(
    pasta === null ? SEM_PASTA : aLerSkillsDaPasta({ environmentId, cwd: pasta }),
  );
  const { installed, drafts, removed } =
    lidas?._tag === "Success" ? lidas.value : { installed: [], drafts: [], removed: [] };
  const skills = skillsOnMachine(
    providers.map((provider) => ({ skills: resolveProviderSkillsForCwd(provider, pasta) })),
    installed,
    disabled,
  );
  const daMaquina = assistentes.filter(
    (item) => item.environmentId === environmentId && item.ligada,
  );

  const explicadas = useExplicacoes(environmentId, lidas === null || aLer ? [] : skills);

  const apagar = async (input: JocaSkillRemoveInput) => {
    setAApagar(null);
    const resultado = await apagarSkill(environmentId, input);
    if (resultado._tag === "Success") return setLidas(resultado);
    toastManager.add({
      type: "error",
      title: gt`The skill is still there`,
      description: textoDoEcra(resultado.error),
    });
  };

  const voltar = async (name: string, versionId: string) => {
    setAVoltar(null);
    const resultado = await voltarSkill(environmentId, { name, versionId });
    if (resultado._tag === "Success") return setLidas(resultado);
    toastManager.add({
      type: "error",
      title: gt`Couldn't save the change`,
      description: textoDoEcra(resultado.error),
    });
  };
  const ligar = async (name: string, ligada: boolean) => {
    const resultado = await ligarSkill(environmentId, name, ligada);
    if (resultado._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: gt`Couldn't save the change`,
      description: textoDoEcra(resultado.error),
    });
  };

  const visiveis = skills.filter(({ name, description }) =>
    skillMatches(procura, name, description, explicadas[name] ?? ""),
  );
  return (
    <>
      <SettingsSection
        id="joca-skills"
        title={gt`Skills`}
        description={gt`Things your agents know how to do. One that is off is not given to any agent on this machine; its files stay as they are.`}
        headerAction={
          podeMudar ? (
            <div className="flex gap-2">
              {daMaquina.length === 0 ? null : (
                <Button size="xs" variant="outline" onClick={() => setAPedir(true)}>
                  <T>Have one written</T>
                </Button>
              )}
              <Button size="xs" onClick={() => setAJuntar({})}>
                <T>Add a skill</T>
              </Button>
            </div>
          ) : null
        }
      >
        {lidas?._tag === "Failure" ? (
          <SettingsRow
            title={gt`Couldn't read the skills the app installed`}
            description={lidas.error}
            control={
              <Button
                size="xs"
                variant="outline"
                onClick={() => void lerSkillsDaApp(environmentId).then(setLidas)}
              >
                <T>Try again</T>
              </Button>
            }
          />
        ) : null}
        {drafts.map((draft) => (
          <Rascunho
            key={`${draft.assistantId}:${draft.name}`}
            draft={draft}
            disabled={!podeMudar}
            onVer={() => setAJuntar({ source: { type: "folder", path: draft.path } })}
            onApagar={() => setAApagar({ name: draft.name, draftOf: draft.assistantId })}
          />
        ))}
        {lidas === null || (aLer && skills.length === 0) ? <SettingsLoadingNotice /> : null}
        {skills.length < SKILLS_WITH_SEARCH ? null : (
          <div className="px-3 py-3 sm:px-4">
            <Input
              type="search"
              value={procura}
              onChange={(event) => setProcura(event.currentTarget.value)}
              placeholder={gt`Find a skill`}
              aria-label={gt`Find a skill`}
            />
          </div>
        )}
        {lidas?._tag === "Success" && visiveis.length === 0 && !(aLer && skills.length === 0) ? (
          <SettingsRow
            title={skills.length === 0 ? gt`No skills on this machine yet` : gt`No skill like that`}
          />
        ) : null}
        {visiveis.map((skill) => (
          <Linha
            key={skill.name}
            skill={skill}
            explicacao={explicadas[skill.name] ?? skill.description}
            disabled={!podeMudar}
            onMudar={(ligada) => void ligar(skill.name, ligada)}
            onVoltar={() => setAVoltar({ name: skill.name, versoes: skill.previous })}
            onApagar={() => setAApagar({ name: skill.name })}
          />
        ))}
        {removed.map(({ name, previous }) => (
          <SettingsRow
            key={`-${name}`}
            title={<span data-joca-sem-traducao>{name}</span>}
            description={gt`You deleted it. It is kept here in case you want it back.`}
            control={
              <div className="flex gap-2">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!podeMudar}
                  onClick={() => setAApagar({ name, forget: true })}
                >
                  <T>Delete for good</T>
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!podeMudar}
                  onClick={() => setAVoltar({ name, versoes: previous })}
                >
                  <T context="puts a deleted skill back">Bring back</T>
                </Button>
              </div>
            }
          />
        ))}
      </SettingsSection>
      {aJuntar === null ? null : (
        <JuntarSkill
          environmentId={environmentId}
          {...aJuntar}
          onClose={() => setAJuntar(null)}
          onInstalada={(value) => setLidas({ _tag: "Success", value })}
        />
      )}
      {aVoltar === null ? null : (
        <VersoesDaSkill
          {...aVoltar}
          onClose={() => setAVoltar(null)}
          onVoltar={(versionId) => void voltar(aVoltar.name, versionId)}
        />
      )}
      {aPedir ? (
        <PedirSkill
          environmentId={environmentId}
          assistentes={daMaquina}
          onClose={() => setAPedir(false)}
        />
      ) : null}
      <AlertDialog
        open={aApagar !== null}
        onOpenChange={(aberto) => (aberto ? undefined : setAApagar(null))}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Delete the skill ${{ name: aApagar?.name ?? "" }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {aApagar?.forget === true ? (
                <T>Its earlier versions are deleted too. This can't be undone.</T>
              ) : aApagar?.draftOf === undefined ? (
                <T>
                  It is removed from this machine for every agent. Assistants you gave it to keep
                  their copy. You can bring it back from this page, with any changes you made.
                </T>
              ) : (
                <T>What the assistant wrote is deleted from its folder.</T>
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
                if (aApagar !== null) void apagar(aApagar);
              }}
            >
              <T>Delete</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

function Rascunho(props: {
  readonly draft: JocaSkillDraft;
  readonly disabled: boolean;
  readonly onVer: () => void;
  readonly onApagar: () => void;
}) {
  const gt = useGT();
  const { draft } = props;
  return (
    <SettingsRow
      title={<span data-joca-sem-traducao>{draft.name}</span>}
      description={<span data-joca-sem-traducao>{draft.description}</span>}
      status={gt`${{ name: draft.assistantName }} wrote it. It does nothing until you install it.`}
      control={
        <div className="flex gap-2">
          <Button size="xs" variant="outline" disabled={props.disabled} onClick={props.onApagar}>
            <T>Delete</T>
          </Button>
          <Button size="xs" disabled={props.disabled} onClick={props.onVer}>
            <T>See and install</T>
          </Button>
        </div>
      }
    />
  );
}

function Linha(props: {
  readonly skill: SkillOnMachine;
  readonly explicacao: string;
  readonly disabled: boolean;
  readonly onMudar: (ligada: boolean) => void;
  readonly onVoltar: () => void;
  readonly onApagar: () => void;
}) {
  const gt = useGT();
  const { skill } = props;
  const { title, plugin } = skillTitle(skill.name);
  return (
    <SettingsRow
      title={
        <span className="wrap-anywhere" data-joca-sem-traducao>
          {title}
          {plugin === null ? null : (
            <span className="font-normal text-muted-foreground"> · {plugin}</span>
          )}
        </span>
      }
      description={
        <span className="line-clamp-3 wrap-anywhere" data-joca-sem-traducao>
          {props.explicacao}
        </span>
      }
      status={skill.changed ? gt`Changed by you` : null}
      control={
        <div className="flex items-center gap-2">
          {skill.previous.length === 0 ? null : (
            <Button size="xs" variant="ghost" disabled={props.disabled} onClick={props.onVoltar}>
              <T>Earlier versions</T>
            </Button>
          )}
          {skill.fromApp ? (
            <Button size="xs" variant="ghost" disabled={props.disabled} onClick={props.onApagar}>
              <T>Delete</T>
            </Button>
          ) : null}
          <Switch
            checked={skill.on}
            disabled={props.disabled}
            aria-label={gt`Give ${{ name: title }} to agents`}
            onCheckedChange={props.onMudar}
          />
        </div>
      }
    />
  );
}
