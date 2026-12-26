import type { JocaSettingsSection } from "@t3tools/client-runtime/state/joca-definicoes";
import type { ReactNode } from "react";

export type JocaSettingsRenderer = (section: JocaSettingsSection) => ReactNode;
