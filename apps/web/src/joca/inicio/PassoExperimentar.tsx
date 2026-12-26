// Joca Studio — o último passo do guia: arrancar com o computador, o que ficou ligado e o que falta.
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { useWelcomeAgents } from "../../components/onboarding/WelcomePage";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { environmentShell } from "../../state/shell";
import { textoDoEcra } from "../i18n/texto";
import { JocaOpenAtLoginRow } from "../OpenAtLoginRow";
import { lerEstadoDoCofre } from "../assistente/cofre/rpc";
import { useListaDosAssistentes } from "../assistentes/dados";
import { FecharJanela } from "../avisos/definicoes";
import { lerConexoes } from "../conexoes/rpc";
import { readGithub } from "../github/rpc";
import { useProjetosDaPessoa } from "../sidebar/foraDosChats";
import type { Passo } from "./passos";
import { type Item, type Leituras, linhasDoResumo } from "./resumo";

/** What is connected, read when the step opens. */
function useLeituras(environmentId: EnvironmentId): Leituras {
  const { readyCount, checking } = useWelcomeAgents(environmentId);
  const [github, setGithub] = useState<string | null | undefined>(undefined);
  const [google, setGoogle] = useState<ReadonlyArray<string> | null>(null);
  const [cofre, setCofre] = useState<JocaVaultStatus | null>(null);
  const servidores = useEnvironmentSettings(environmentId, (settings) => settings.mcpServers);
  const projetos = useProjetosDaPessoa().filter(
    (project) => project.environmentId === environmentId && project.archivedAt == null,
  );
  const projetosLidos = useAtomValue(environmentShell.statusAtom(environmentId)) === "live";
  const assistentes = useListaDosAssistentes();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server who is signed in when the step opens
  useEffect(() => {
    let atual = true;
    void readGithub(environmentId).then((resultado) => {
      if (atual && resultado._tag === "Success") setGithub(resultado.value.account);
    });
    void lerConexoes("google").then((resultado) => {
      if (!atual || resultado._tag !== "Success") return;
      setGoogle(
        resultado.value.googleAccounts
          .filter((conta) => conta.status === "connected")
          .map((conta) => conta.user ?? conta.label),
      );
    });
    void lerEstadoDoCofre().then((resultado) => {
      if (atual && resultado._tag === "Success") setCofre(resultado.value);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  return {
    agentes: checking && readyCount === 0 ? null : readyCount,
    github,
    google,
    ferramentas: Object.values(servidores),
    cofre,
    projetos: projetosLidos ? projetos : null,
    assistentes,
    aqui: environmentId,
  };
}

export function PassoExperimentar({
  environmentId,
  irPara,
}: {
  readonly environmentId: EnvironmentId;
  readonly irPara: (passo: Passo) => void;
}) {
  const gt = useGT();
  const linhas = linhasDoResumo(useLeituras(environmentId));
  const nomes: Readonly<Record<Item, string>> = {
    inteligencia: gt`Intelligence`,
    github: gt`GitHub`,
    google: gt`Google`,
    ferramentas: gt`Tools`,
    cofre: gt`Vault and recovery phrase`,
    projetos: gt`Projects`,
    assistente: gt`Assistant`,
  };
  return (
    <>
      <SettingsSection id="joca-guide-summary" title={gt`Connected and missing`}>
        {linhas.map((linha) => (
          <SettingsRow
            key={linha.item}
            title={nomes[linha.item]}
            description={
              linha.estado === "a-ler"
                ? gt`Checking…`
                : linha.estado === "sem-ligacao"
                  ? gt`On ${{ name: linha.detalhe }}, not reachable right now.`
                  : linha.estado === "falta"
                    ? linha.item === "inteligencia"
                      ? gt`Missing. Until you connect it, nothing answers.`
                      : gt`Missing`
                    : linha.detalhe === ""
                      ? gt`Connected`
                      : gt`Connected: ${{ detail: linha.detalhe }}`
            }
            control={
              linha.estado === "falta" ? (
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={gt`Sort out: ${{ name: textoDoEcra(nomes[linha.item]) }}`}
                  onClick={() => irPara(linha.passo)}
                >
                  {gt`Sort it out`}
                </Button>
              ) : null
            }
          />
        ))}
      </SettingsSection>
      <SettingsSection id="joca-guide-startup" title={gt`Keep the assistants working`}>
        <JocaOpenAtLoginRow />
        <FecharJanela />
      </SettingsSection>
    </>
  );
}
