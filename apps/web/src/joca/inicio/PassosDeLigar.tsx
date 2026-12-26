// Joca Studio — os passos do guia que ligam coisas: contas, ferramentas, cofre, projetos e assistente.
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { WelcomeProjects } from "../../components/onboarding/WelcomePage";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Dialog, DialogPopup } from "../../components/ui/dialog";
import { JocaCofreRow } from "../assistente/cofre/DefinicaoCofre";
import { JanelaDeCriar } from "../assistentes/CriarAssistente";
import {
  criarAssistente,
  useListaDosAssistentes,
  useMaquinasQueSeGerem,
} from "../assistentes/dados";
import { SeccoesDoCofre } from "../cofre/Seguranca";
import { Conexoes } from "../conexoes/PaginaConexoes";
import { GithubSection } from "../github/GithubSection";
import { textoDoEcra } from "../i18n/texto";
import { CreateProjectDialogBody } from "../sidebar/CreateProjectDialog";
import { useProjetosDaPessoa } from "../sidebar/foraDosChats";
import { assistentesProntos, projetoAberto } from "./resumo";

export function PassoContas({ environmentId }: { readonly environmentId: EnvironmentId }) {
  return (
    <>
      <GithubSection semAvancado />
      <Conexoes environmentId={environmentId} parte="google" />
    </>
  );
}

export function PassoFerramentas({ environmentId }: { readonly environmentId: EnvironmentId }) {
  return <Conexoes environmentId={environmentId} parte="ferramentas" />;
}

export function PassoCofre() {
  const gt = useGT();
  return (
    <>
      <SettingsSection id="joca-guide-vault" title={gt`Where it lives`}>
        <JocaCofreRow />
      </SettingsSection>
      <SeccoesDoCofre parte="importar" />
      <SeccoesDoCofre parte="frase" />
    </>
  );
}

export function PassoProjetos({
  environmentId,
  isImporting,
  setIsImporting,
  onImported,
}: {
  readonly environmentId: EnvironmentId;
  readonly isImporting: boolean;
  readonly setIsImporting: (value: boolean) => void;
  readonly onImported: () => void;
}) {
  const gt = useGT();
  const projetos = useProjetosDaPessoa().filter(
    (project) => project.environmentId === environmentId && projetoAberto(project),
  );
  const [aJuntar, setAJuntar] = useState(false);
  return (
    <>
      <WelcomeProjects
        environmentId={environmentId}
        isImporting={isImporting}
        setIsImporting={setIsImporting}
        onImported={onImported}
      />
      <SettingsSection id="joca-guide-projects" title={gt`Your folders`}>
        <SettingsRow
          title={gt`Add a folder`}
          description={
            projetos.length === 0 ? (
              gt`No project yet.`
            ) : (
              <span data-joca-sem-traducao>
                {projetos.map((project) => project.title).join(", ")}
              </span>
            )
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={isImporting}
              onClick={() => setAJuntar(true)}
            >
              {gt`Choose a folder`}
            </Button>
          }
        />
      </SettingsSection>
      <Dialog open={aJuntar} onOpenChange={setAJuntar}>
        <DialogPopup>
          {aJuntar ? (
            <CreateProjectDialogBody semAbrirChat onClose={() => setAJuntar(false)} />
          ) : null}
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function PassoAssistente({ onCriado }: { readonly onCriado: () => void }) {
  const gt = useGT();
  const lista = useListaDosAssistentes();
  const gerem = useMaquinasQueSeGerem();
  const prontos = assistentesProntos(lista);
  const [modelo, setModelo] = useState<{ name: string; instructions: string } | null>(null);
  const exemplos = [
    {
      name: gt`Chief of staff`,
      instructions: gt`You keep my week in order: what is due, what waits for an answer and what can wait. Each morning, tell me the three things that matter today. Ask before you send anything to anyone.`,
      resumo: gt`Keeps your week in order and says what matters today.`,
    },
    {
      name: gt`Curator`,
      instructions: gt`You collect what is worth reading and watching about the subjects I give you, drop the repeated and the weak, and give me a short list with the reason for each.`,
      resumo: gt`Picks what is worth reading and watching about your subjects.`,
    },
  ];
  return (
    <>
      <SettingsSection id="joca-guide-assistant" title={gt`Start from`}>
        <SettingsRow
          title={gt`From scratch`}
          description={gt`You write the name and the task.`}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() => setModelo({ name: "", instructions: "" })}
            >
              {gt`Create assistant`}
            </Button>
          }
        />
        {exemplos.map((exemplo) => (
          <SettingsRow
            key={exemplo.name}
            title={exemplo.name}
            description={exemplo.resumo}
            control={
              <Button
                size="sm"
                variant="outline"
                aria-label={gt`Use the example: ${{ name: textoDoEcra(exemplo.name) }}`}
                // These go into fields, which the page translation never touches.
                onClick={() =>
                  setModelo({
                    name: textoDoEcra(exemplo.name),
                    instructions: textoDoEcra(exemplo.instructions),
                  })
                }
              >
                {gt`Use this example`}
              </Button>
            }
          />
        ))}
      </SettingsSection>
      {prontos.length > 0 ? (
        <p className="text-sm text-muted-foreground" role="status">
          {gt`You already have: ${{
            names: prontos.map((item) => item.assistente.name).join(", "),
          }}`}
        </p>
      ) : null}
      {modelo === null ? null : (
        <JanelaDeCriar
          lista={lista}
          gerem={gerem}
          criar={criarAssistente}
          // The guide goes on to its last step, which offers the first conversation.
          abrir={async () => onCriado()}
          aberta
          inicial={modelo}
          onFechar={() => setModelo(null)}
        />
      )}
    </>
  );
}
