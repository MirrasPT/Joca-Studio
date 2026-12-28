// Joca Studio — the computer's button at the top of an assistant's chat, and the sheet it opens.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";

import type { AppBarAction } from "../../components/ui/AppBar.types";
import { useComputadorDoChat } from "./computadorDoChat";
import { FolhaDoComputador } from "./FolhaDoComputador";

export function useCabecalhoDoComputador(ref: ScopedThreadRef | null): {
  readonly actions: ReadonlyArray<AppBarAction>;
  readonly folha: ReactNode;
} {
  const gt = useGT();
  const computador = useComputadorDoChat(ref);
  const [aberta, setAberta] = useState(false);
  if (computador === null) return { actions: [], folha: null };
  const { nome, inControl } = computador;
  return {
    actions: [
      {
        accessibilityLabel: inControl
          ? gt`Computer of ${{ name: nome }}: you have the mouse and keyboard`
          : gt`Computer of ${{ name: nome }}`,
        icon: "desktopcomputer",
        pinned: true,
        dot: inControl,
        onPress: () => setAberta(true),
      },
    ],
    folha: aberta ? (
      <FolhaDoComputador
        computador={computador}
        onFechar={() => {
          setAberta(false);
          computador.refresh();
        }}
      />
    ) : null,
  };
}
