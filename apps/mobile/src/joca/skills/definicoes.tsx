import { useAmbienteDoJoca } from "../avisos/rpc";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { SeccaoSkills } from "./SeccaoSkills";

function NaMaquinaDaCasa() {
  const environmentId = useAmbienteDoJoca();
  return environmentId === null ? null : (
    <SeccaoSkills key={environmentId} environmentId={environmentId} />
  );
}

export const renderSection: JocaSettingsRenderer = () => <NaMaquinaDaCasa />;
