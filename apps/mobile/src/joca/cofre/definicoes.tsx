import { useAmbienteDoJoca } from "../avisos/rpc";
import { SearchTargetRow } from "../definicoes/alvo";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { SeccaoCofre } from "./SeccaoCofre";

function NoCofre(props: { readonly parte: "importar" | "itens" | "copias" }) {
  const ambiente = useAmbienteDoJoca();
  return ambiente === null ? null : (
    <SeccaoCofre key={ambiente} ambiente={ambiente} parte={props.parte} />
  );
}

export const renderSection: JocaSettingsRenderer = (section) => (
  <SearchTargetRow ids={section.options.map(({ targetId }) => targetId)}>
    <NoCofre
      parte={
        section.id === "vault-import"
          ? "importar"
          : section.id === "vault-items"
            ? "itens"
            : "copias"
      }
    />
  </SearchTargetRow>
);
