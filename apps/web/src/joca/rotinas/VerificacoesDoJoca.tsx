// Joca Studio — ROT-TAREFAS: «JOCA's checks» no fundo das Tarefas agendadas: o modelo de decisão, as
// credenciais das verificações (só «guardada» ou não, nunca o valor) e o gasto de 30 dias por tarefa.
// Vive no JOCA da casa (a máquina do cofre). As peças vieram do separador «Rotinas» dos avisos.
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaCredentialName,
  JocaDecisionProvider,
  JocaRoutineSpend,
  JocaRoutinesSnapshot,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { rotuloDaCredencial, rotuloDoModelo } from "../assistente/avisos/logica";
import { avisarSeFalhou, esquecerCredencial } from "../assistente/avisos/rpc";
import { ambienteDoJocaAtom } from "../assistente/casa";
import { resumoDoGasto } from "../assistente/regras/logica";
import { lerGastoDasRotinas } from "../assistente/regras/rpc";
import { recarregarRotinas, useRotinasDoAmbiente } from "./rotinasDoAmbiente";

const CREDENCIAIS: ReadonlyArray<JocaCredentialName> = [
  "jev",
  "openai",
  "gemini",
  "email",
  "calendar",
  "firebase",
];

const MODELOS: ReadonlyArray<JocaDecisionProvider> = ["plan", "jev", "openai", "gemini"];

/** As credenciais das verificações: guardada ou não, e «Esquecer». */
function ListaDeCredenciais(props: {
  readonly snapshot: JocaRoutinesSnapshot;
  readonly ocupado: boolean;
  readonly onEsquecer: (name: JocaCredentialName) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <ul className="flex flex-col gap-1">
      {CREDENCIAIS.map((name) => (
        <li key={name} className="flex items-center gap-2">
          <span className="min-w-0 flex-1">{rotuloDaCredencial(name, messages)}</span>
          <span className="text-muted-foreground text-xs">
            {props.snapshot.credentials[name] ? gt`Saved` : gt`Not set`}
          </span>
          {props.snapshot.credentials[name] ? (
            <Button
              variant="ghost"
              size="xs"
              disabled={props.ocupado}
              onClick={() => props.onEsquecer(name)}
            >
              {gt`Forget`}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** O modelo que decide, nas verificações, se uma novidade merece o dono. */
export function SeletorDoModelo(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const modelo = useEnvironmentSettings(props.environmentId, (s) => s.jocaDecisionProvider);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  return (
    <Select
      value={modelo}
      onValueChange={(value) => {
        const escolhido = MODELOS.find((item) => item === value);
        if (escolhido !== undefined && escolhido !== modelo) {
          updateSettings({ jocaDecisionProvider: escolhido });
        }
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-52" aria-label={gt`Decision model`}>
        <SelectValue>{rotuloDoModelo(modelo, messages)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {MODELOS.map((item) => (
          <SelectItem key={item} hideIndicator value={item}>
            {rotuloDoModelo(item, messages)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

export function VerificacoesDoJoca() {
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  if (environmentId === null) return null;
  return <Verificacoes environmentId={environmentId} />;
}

function Verificacoes(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const { snapshot, erro } = useRotinasDoAmbiente(props.environmentId);
  const [ocupado, setOcupado] = useState(false);
  const [gasto, setGasto] = useState<ReadonlyArray<JocaRoutineSpend>>([]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the 30-day spend of JOCA's checks from the server when the page opens
  useEffect(() => {
    let atual = true;
    void lerGastoDasRotinas().then((resultado) => {
      if (!atual) return;
      if (resultado._tag === "Failure") {
        console.warn("[joca-reg] routineSpendRead failed", resultado.error);
        return;
      }
      setGasto(resultado.value.routines);
    });
    return () => {
      atual = false;
    };
  }, []);

  if (snapshot === null) {
    return erro === null ? null : (
      <SettingsSection title={gt`The assistant's checks`}>
        <SettingsRow
          title={gt`Couldn't read the assistant's routines`}
          description={erro}
          role="alert"
        />
      </SettingsSection>
    );
  }
  const nomes = new Map(snapshot.routines.map((routine) => [routine.id, routine.name] as const));
  const comGasto = gasto.filter((spend) => nomes.has(spend.routineId));
  return (
    <SettingsSection title={gt`The assistant's checks`}>
      <SettingsRow
        title={gt`Decision model`}
        description={gt`In use: ${{ name: rotuloDoModelo(snapshot.decision.effective, messages) }}`}
        control={<SeletorDoModelo environmentId={props.environmentId} />}
      />
      <SettingsRow
        title={gt`Credentials`}
        description={gt`Used by the checks before a task runs. Only whether each one is saved shows here.`}
      >
        <div className="pt-2 text-sm">
          <ListaDeCredenciais
            snapshot={snapshot}
            ocupado={ocupado}
            onEsquecer={(name) => {
              setOcupado(true);
              void esquecerCredencial({ name }).then(async (resultado) => {
                avisarSeFalhou(gt`Couldn't save the change`, resultado);
                await recarregarRotinas(props.environmentId);
                setOcupado(false);
              });
            }}
          />
        </div>
      </SettingsRow>
      <SettingsRow
        title={gt`Spend in the last 30 days`}
        description={comGasto.length === 0 ? gt`No spend yet.` : undefined}
      >
        {comGasto.length === 0 ? null : (
          <ul className="flex flex-col gap-1 pt-2 text-xs">
            {comGasto.map((spend) => (
              <li key={spend.routineId} className="flex flex-wrap gap-x-2">
                <span className="font-medium">{nomes.get(spend.routineId)}</span>
                <span className="text-muted-foreground">{resumoDoGasto(spend, messages)}</span>
              </li>
            ))}
          </ul>
        )}
      </SettingsRow>
      <SettingsRow
        title={gt`Phone push`}
        description={gt`${{ count: snapshot.push.devices }} devices`}
      />
    </SettingsSection>
  );
}
