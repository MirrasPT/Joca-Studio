// Joca Studio — what the dot on the Bots and Computer tabs says.
import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import type { RightPanelKind } from "../../rightPanelStore";
import { useEnvironmentQuery } from "../../state/query";
import { bots } from "../bots/estado";
import { useAssistenteDoChat } from "../virtual/computadorDoChat";
import { virtualAtoms } from "../virtual/dados";

export type JocaTabSignal = "bots waiting" | "mouse held";

const NINGUEM_ESPERA = Atom.make(false);
const alguemEsperaAtom = Atom.family((atom: ReturnType<typeof bots.botsAtom>) =>
  Atom.make((get) => get(atom).bots.some((bot) => bot.state === "waiting")),
);

export function useJocaTabSignal(
  kind: RightPanelKind,
  chat: ScopedThreadRef | undefined,
): JocaTabSignal | null {
  const espera = useAtomValue(
    kind === "bots" && chat ? alguemEsperaAtom(bots.botsAtom(chat)) : NINGUEM_ESPERA,
  );
  const assistente = useAssistenteDoChat(kind === "computer" ? chat : null);
  const computador = useEnvironmentQuery(
    assistente === null
      ? null
      : virtualAtoms.presence({ environmentId: assistente.environmentId, input: {} }),
  );
  if (espera) return "bots waiting";
  return assistente !== null && computador.data?.inControl.includes(assistente.assistant.id)
    ? "mouse held"
    : null;
}
