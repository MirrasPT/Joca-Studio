// JOCA: VOZ-LIVE — que chat está em conversa por voz. Uma de cada vez: o microfone e o
// altifalante são um só.
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";

export const conversaAtivaAtom = Atom.make<ScopedThreadRef | null>(null).pipe(Atom.keepAlive);

export const abrirConversaPorVoz = (chat: ScopedThreadRef) =>
  appAtomRegistry.set(conversaAtivaAtom, chat);

export const fecharConversaPorVoz = () => appAtomRegistry.set(conversaAtivaAtom, null);
