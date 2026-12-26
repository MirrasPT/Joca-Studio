// Joca Studio — o guia de arranque: oito passos, todos saltáveis, retomados onde a pessoa ficou.
// Cada passo usa o fluxo verdadeiro da sua área; aqui só se ordenam.
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { AgentsSection, useWelcomeAgents } from "../../components/onboarding/WelcomePage";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { SidebarInset } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { completeOnboarding } from "../../onboarding/firstRun";
import { useEnvironmentIdentities } from "../../state/environments";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useAbrirAssistente } from "../assistentes/abrir";
import { useListaDosAssistentes } from "../assistentes/dados";
import { JocaRestoreHoldBanner } from "../permissoes/Suspender";
import { JaTenhoUmaCopia } from "../cofre/Repor";
import { ImagemDoChat, ImagemDosAssistentes, ImagemDosBots } from "./Imagens";
import { CHAVE_DO_PASSO, type Passo, PassoGuardado, PASSOS, posicao } from "./passos";
import { passoAnterior, passoSeguinte } from "./passos";
import {
  PassoAssistente,
  PassoCofre,
  PassoContas,
  PassoFerramentas,
  PassoProjetos,
} from "./PassosDeLigar";
import { PassoExperimentar } from "./PassoExperimentar";
import { assistentesProntos } from "./resumo";

export function Guia({
  environmentId,
  onDone,
}: {
  readonly environmentId: EnvironmentId;
  readonly onDone: () => void | Promise<void>;
}) {
  const gt = useGT();
  const [guardado, guardar] = useLocalStorage(CHAVE_DO_PASSO, null, PassoGuardado);
  // A restore that worked is saved as the last step at once; its window stays over the first one.
  const [porFechar, setPorFechar] = useState(false);
  const passo: Passo = porFechar ? "conhecer" : (guardado ?? "conhecer");
  const concluidoAntes = useClientSettings((settings) => settings.onboardingCompletedAt) !== null;
  const [aTerminar, setATerminar] = useState(false);
  const [aImportar, setAImportar] = useState(false);
  const { readyCount } = useWelcomeAgents(environmentId);
  const abrirAssistente = useAbrirAssistente();
  const primeiro = assistentesProntos(useListaDosAssistentes())[0];
  const label =
    useEnvironmentIdentities().find((item) => item.environmentId === environmentId)?.label ??
    gt`this computer`;

  const titulos: Readonly<Record<Passo, string>> = {
    conhecer: gt`Get to know the app`,
    inteligencia: gt`Connect the intelligence`,
    contas: gt`Connect your accounts`,
    ferramentas: gt`Add tools`,
    cofre: gt`Create the vault`,
    projetos: gt`Bring your projects`,
    assistente: gt`Create your first assistant`,
    experimentar: gt`Try it out`,
  };
  const explicacoes: Readonly<Record<Passo, string>> = {
    conhecer: gt`A few short steps. You can skip any of them and come back later from Settings → General.`,
    inteligencia: gt`The only step without which nothing answers. The app looks for what is already on this computer.`,
    contas: gt`Only the ones you want. You can connect more later in Settings → Connections and skills.`,
    ferramentas: gt`Tools the agents can use, added with one click. All optional.`,
    cofre: gt`Passwords and keys stay in the vault. Import what you have and, at the end, save the recovery phrase: without it, a backup can’t be opened.`,
    projetos: gt`Folders already on this computer, from your agents’ history or chosen by you. Or start with none.`,
    assistente: gt`It has a name, an image and a task. Start from scratch or from an example.`,
    experimentar: gt`Here is what got connected and what is still missing.`,
  };

  const irPara = (proximo: Passo) => guardar(proximo);

  const terminar = async (depois: () => void | Promise<void>) => {
    setATerminar(true);
    try {
      await completeOnboarding();
    } catch {
      setATerminar(false);
      toastManager.add({
        type: "error",
        title: gt`Could not finish setup`,
        description: gt`Your settings could not be saved. Try again.`,
      });
      return;
    }
    guardar(null);
    await depois();
  };

  const reposta = () => {
    setPorFechar(true);
    irPara("experimentar");
  };

  let conteudo: ReactNode;
  switch (passo) {
    case "conhecer":
      conteudo = (
        <PassoConhecer
          environmentId={environmentId}
          onReposta={reposta}
          onFechada={() => setPorFechar(false)}
        />
      );
      break;
    case "inteligencia":
      conteudo = (
        <>
          <AgentsSection
            semTitulo
            environmentId={environmentId}
            label={label}
            isPrimary
            setupInstanceId={undefined}
            onImportSourceEnabled={() => {}}
          />
          {readyCount === 0 ? (
            <p className="text-sm text-muted-foreground" role="status">
              {gt`Without any intelligence connected, chats and assistants don’t answer yet. You can connect it later in Settings → Intelligence.`}
            </p>
          ) : null}
        </>
      );
      break;
    case "contas":
      conteudo = <PassoContas environmentId={environmentId} />;
      break;
    case "ferramentas":
      conteudo = <PassoFerramentas environmentId={environmentId} />;
      break;
    case "cofre":
      conteudo = <PassoCofre />;
      break;
    case "projetos":
      conteudo = (
        <PassoProjetos
          environmentId={environmentId}
          isImporting={aImportar}
          setIsImporting={setAImportar}
          onImported={() => irPara(passoSeguinte("projetos"))}
        />
      );
      break;
    case "assistente":
      conteudo = <PassoAssistente onCriado={() => irPara(passoSeguinte("assistente"))} />;
      break;
    case "experimentar":
      conteudo = <PassoExperimentar environmentId={environmentId} irPara={irPara} />;
      break;
  }

  const ocupado = aTerminar || aImportar;
  const ultimo = passo === "experimentar";
  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt`Welcome`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        {/* The desktop window only moves where CSS opts in, so keep a titlebar strip. */}
        {isElectron ? <WorkspacePageHeader electron /> : null}
        {/* Keyed by step, so each one starts at the top. */}
        <div key={passo} className="min-h-0 flex-1 overflow-y-auto scrollbar-gutter-both">
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col gap-6 px-6 pt-10">
            <JocaRestoreHoldBanner />
            <header className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-muted-foreground">
                  {gt`Step ${{ number: posicao(passo) + 1 }} of ${{ total: PASSOS.length }}`}
                </p>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={ocupado}
                  onClick={() => void terminar(onDone)}
                >
                  {concluidoAntes ? gt`Close the guide` : gt`Skip the guide`}
                </Button>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground">
                {titulos[passo]}
              </h1>
              <p className="text-sm text-muted-foreground">{explicacoes[passo]}</p>
            </header>
            {conteudo}
            {/* Stays in view: some steps are longer than the window. */}
            <footer className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background py-4">
              <Button
                variant="ghost"
                disabled={ocupado || passo === "conhecer"}
                onClick={() => irPara(passoAnterior(passo))}
              >
                {gt`Previous step`}
              </Button>
              {!ultimo ? (
                <Button disabled={ocupado} onClick={() => irPara(passoSeguinte(passo))}>
                  {passo === "inteligencia" && readyCount === 0 ? gt`Skip this step` : gt`Continue`}
                </Button>
              ) : primeiro === undefined ? (
                <Button disabled={ocupado} onClick={() => void terminar(onDone)}>
                  {gt`Finish`}
                </Button>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="outline"
                    disabled={ocupado}
                    onClick={() => void terminar(onDone)}
                  >
                    {gt`Finish`}
                  </Button>
                  <Button
                    disabled={ocupado}
                    onClick={() =>
                      // The guide leaves first: the chat can take a while to open.
                      void terminar(async () => {
                        await onDone();
                        await abrirAssistente({
                          environmentId: primeiro.environmentId,
                          assistantId: primeiro.assistente.id,
                          name: primeiro.assistente.name,
                          mainThreadId: primeiro.assistente.mainThreadId,
                        });
                      })
                    }
                  >
                    {gt`Talk with ${{ name: primeiro.assistente.name }}`}
                  </Button>
                </div>
              )}
            </footer>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}

/** «I already have a backup» comes first: a restore that works skips to the last step. */
function PassoConhecer({
  environmentId,
  onReposta,
  onFechada,
}: {
  readonly environmentId: EnvironmentId;
  readonly onReposta: () => void;
  readonly onFechada: () => void;
}) {
  const gt = useGT();
  return (
    <>
      <SettingsSection id="joca-guide-backup" title={gt`Coming from another computer?`}>
        <SettingsRow
          title={gt`Restore a backup`}
          description={gt`It brings your things and skips the rest of the guide.`}
          control={
            <JaTenhoUmaCopia
              environmentId={environmentId}
              onReposta={onReposta}
              onFechada={onFechada}
            />
          }
        />
      </SettingsSection>
      <SettingsSection id="joca-guide-what" title={gt`What you find here`}>
        <SettingsRow
          title={gt`Assistants`}
          description={gt`Each one has a name and a task of its own, remembers what it did and can work at set times.`}
          control={<ImagemDosAssistentes environmentId={environmentId} />}
        />
        <SettingsRow
          title={gt`Chats`}
          description={gt`Conversations with an agent about a project or about anything.`}
          control={<ImagemDoChat />}
        />
        <SettingsRow
          title={gt`Bots`}
          description={gt`Helpers that a chat or an assistant sends off to do one job, and that live inside it.`}
          control={<ImagemDosBots />}
        />
      </SettingsSection>
    </>
  );
}
