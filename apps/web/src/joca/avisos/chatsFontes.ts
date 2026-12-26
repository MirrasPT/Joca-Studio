// Joca Studio (ROT): de onde a janela lê os avisos dos chats, e que servidores os criam.
import { Atom } from "effect/reactivity";

import { environmentServerConfigsAtom } from "../../state/server";
import { avisosDeTodasAtom } from "../assistente/avisos/rpc";

/** The chats' notices of every machine, each with its machine. */
export const avisosDosChatsAtom = Atom.make(
  (get) => get(avisosDeTodasAtom)?.todos.filter((aviso) => aviso.source.chat === true) ?? null,
);

/** The machines that create the chats' notices themselves. */
export const servidoresQueAvisamAtom = Atom.make(
  (get) =>
    new Set(
      [...get(environmentServerConfigsAtom)]
        .filter(([, config]) => config.jocaChatNotices === true)
        .map(([environmentId]) => environmentId),
    ),
);
