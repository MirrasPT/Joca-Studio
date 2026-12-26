import { useAmbienteDoJoca } from "../avisos/rpc";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { SeccaoMemoria } from "./SeccaoMemoria";

function NaMaquinaDaCasa() {
  const environmentId = useAmbienteDoJoca();
  return environmentId === null ? null : (
    <SeccaoMemoria key={environmentId} environmentId={environmentId} />
  );
}

export const renderSection: JocaSettingsRenderer = () => <NaMaquinaDaCasa />;
