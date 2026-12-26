import { useGT } from "gt-react";
import { useState } from "react";

import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { useJocaSettingsAccess } from "../definicoes/useAcessoDefinicoes";

function Voz() {
  const gt = useGT();
  const voz = useClientSettings((settings) => settings.jocaLiveVoz);
  const opcoes = [
    { value: "M02" as const, label: gt`Man` },
    { value: "F07" as const, label: gt`Woman` },
  ];
  return (
    <SettingsRow
      id="live-voice"
      devicePreference
      title={gt`Voice`}
      description={gt`Portuguese voice of the voice conversation. It is synthetic: no real person.`}
      control={
        <Select
          value={voz}
          onValueChange={(value) => {
            if (value === "M02" || value === "F07")
              void updateClientSettings({ jocaLiveVoz: value });
          }}
        >
          <SelectTrigger size="sm" aria-label={gt`Voice`}>
            <SelectValue>{opcoes.find((opcao) => opcao.value === voz)?.label}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {opcoes.map((opcao) => (
              <SelectItem key={opcao.value} value={opcao.value}>
                {opcao.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

/** The person's own spellings, on top of the ones the app brings for tech names. */
function Pronuncias() {
  const gt = useGT();
  const { server, updateServer } = useJocaSettingsAccess();
  const lista = server?.jocaPronuncias ?? [];
  const [escrita, setEscrita] = useState("");
  const [dita, setDita] = useState("");
  const guardar = (jocaPronuncias: typeof lista) =>
    updateServer({ jocaPronuncias }).catch(() => {
      toastManager.add({ type: "error", title: gt`Could not save the pronunciations.` });
      throw new Error("not saved");
    });
  const nova = { escrita: escrita.trim(), dita: dita.trim() };
  return (
    <SettingsRow
      id="live-pronunciations"
      title={gt`Pronunciations`}
      description={gt`The app already says names like GitHub, Claude, Codex, deploy or browser. Add the ones it gets wrong, spelled as they sound in Portuguese.`}
    >
      {lista.map((entrada) => (
        <div key={entrada.escrita} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 wrap-anywhere" translate="no" dir="auto">
            {entrada.escrita} → {entrada.dita}
          </span>
          <Button
            variant="ghost"
            size="xs"
            onClick={() =>
              void guardar(lista.filter((outra) => outra !== entrada)).catch(() => undefined)
            }
          >
            {gt`Remove`}
          </Button>
        </div>
      ))}
      <form
        className="flex flex-col gap-2 pt-2 pb-3 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (!nova.escrita || !nova.dita) return;
          const resto = lista.filter(
            (entrada) => entrada.escrita.toLowerCase() !== nova.escrita.toLowerCase(),
          );
          void guardar([...resto, nova]).then(
            () => {
              setEscrita("");
              setDita("");
            },
            () => undefined,
          );
        }}
      >
        <Input
          aria-label={gt`Written`}
          placeholder={gt`Written, e.g. Kubernetes`}
          maxLength={80}
          value={escrita}
          onChange={(event) => setEscrita(event.target.value)}
        />
        <Input
          aria-label={gt`Said`}
          placeholder={gt`Said, e.g. cubernétis`}
          maxLength={120}
          value={dita}
          onChange={(event) => setDita(event.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={!nova.escrita || !nova.dita || server === null}
        >
          {gt`Add`}
        </Button>
      </form>
    </SettingsRow>
  );
}

function Seccao() {
  const gt = useGT();
  return (
    // As a node: a plain string title is marked as something a person wrote and stays in English.
    <SettingsSection
      title={<>{gt`Voice conversation`}</>}
      description={gt`The computer voice runs on your machine, without the internet after the first download.`}
    >
      <Voz />
      <Pronuncias />
    </SettingsSection>
  );
}

export const renderSection: JocaSettingsRenderer = () => <Seccao />;
