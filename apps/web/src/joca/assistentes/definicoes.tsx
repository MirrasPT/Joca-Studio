import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { CopiaDaBase } from "./CopiaDaBase";
import { JocaPorTrazer } from "./JocaPorTrazer";
import { PaginaDosAssistentes } from "./PaginaDoAssistente";

export const renderSection: JocaSettingsRenderer | null = () => (
  <>
    <JocaPorTrazer />
    <PaginaDosAssistentes />
    <CopiaDaBase />
  </>
);
