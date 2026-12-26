import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { SeccoesDoCofre } from "./Seguranca";

export const renderSection: JocaSettingsRenderer = (section) => (
  <SeccoesDoCofre
    parte={
      section.id === "vault-import" ? "importar" : section.id === "vault-items" ? "itens" : "copias"
    }
  />
);
