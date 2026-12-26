// B3.12: o botão de atualizar o servidor («Copy update command» = `npx t3@…`/`npm i -g t3@…`) e o modo
// «SSH» de «Add environment» instalam o T3 Code original por cima do Joca Studio (dono, 2026-11-16).
// Esconder, não apagar; o servidor também recusa (`apps/server/src/joca/t3Original.ts`).

import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../i18n/messages";

/** `true` enquanto o Joca Studio não se atualizar nem instalar pelo T3 original. */
export function jocaHideT3Installers(): boolean {
  return true;
}

/** Texto que substitui o botão de atualizar o servidor; `undefined` deixa o T3 decidir. */
export function jocaT3UpdatesDenial(resolve: MessageResolver = mSource): string | undefined {
  return jocaHideT3Installers()
    ? resolve(
        msg(
          "Joca Studio does not update or install through the original T3 Code. Install a new Joca Studio build instead.",
        ),
      )
    : undefined;
}
