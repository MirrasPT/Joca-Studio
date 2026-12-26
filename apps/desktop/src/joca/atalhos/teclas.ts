// A combinação em Electron, em teclas virtuais do Windows e as alternativas a sugerir. Sem Electron.
import type { KeybindingShortcut } from "@t3tools/contracts";

import { toElectronAccelerator } from "../../snapShot/snapShot.ts";

/** Winuser.h, «Virtual-Key Codes». Letras, algarismos e F1–F24 saem por conta em `teclaVirtual`. */
const TECLAS_VIRTUAIS: Readonly<Record<string, number>> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  escape: 0x1b,
  " ": 0x20,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  arrowleft: 0x25,
  arrowup: 0x26,
  arrowright: 0x27,
  arrowdown: 0x28,
  insert: 0x2d,
  delete: 0x2e,
};
const VK_SHIFT = 0x10;
const VK_CONTROL = 0x11;
const VK_MENU = 0x12;
const VK_LWIN = 0x5b;
const VK_RWIN = 0x5c;

const teclaDeFuncao = (key: string) => /^f(?:[1-9]|1\d|2[0-4])$/.test(key);

function teclaVirtual(key: string): number | undefined {
  if (/^[a-z0-9]$/.test(key)) return key.toUpperCase().charCodeAt(0);
  if (teclaDeFuncao(key)) return 0x70 + Number(key.slice(1)) - 1;
  return TECLAS_VIRTUAIS[key];
}

/** Uma lista por tecla: basta uma de cada para a combinação estar em baixo (Win esquerda ou direita). */
export function teclasVirtuais(
  shortcut: KeybindingShortcut,
): ReadonlyArray<ReadonlyArray<number>> | undefined {
  const principal = teclaVirtual(shortcut.key);
  if (principal === undefined) return undefined;
  return [
    [principal],
    ...(shortcut.ctrlKey || shortcut.modKey ? [[VK_CONTROL]] : []),
    ...(shortcut.altKey ? [[VK_MENU]] : []),
    ...(shortcut.shiftKey ? [[VK_SHIFT]] : []),
    ...(shortcut.metaKey ? [[VK_LWIN, VK_RWIN]] : []),
  ];
}

/** Sem `modKey`, para «mod» e «ctrl» serem a mesma combinação no Windows e «mod» e «cmd» no Mac. */
export function normalizar(
  shortcut: KeybindingShortcut,
  platform: NodeJS.Platform,
): KeybindingShortcut {
  const key = shortcut.key === "esc" ? "escape" : shortcut.key.toLowerCase();
  if (!shortcut.modKey) return { ...shortcut, key };
  return platform === "darwin"
    ? { ...shortcut, key, modKey: false, metaKey: true }
    : { ...shortcut, key, modKey: false, ctrlKey: true };
}

/** Uma letra solta ou com Shift deixava de se poder escrever em todos os programas. */
export function utilizavel(shortcut: KeybindingShortcut, soltaPermitida: boolean): boolean {
  if (teclaVirtual(shortcut.key) === undefined) return false;
  return (
    shortcut.ctrlKey ||
    shortcut.altKey ||
    shortcut.metaKey ||
    teclaDeFuncao(shortcut.key) ||
    (soltaPermitida && shortcut.key === "escape")
  );
}

export const acelerador = toElectronAccelerator;

/**
 * Candidatas por ordem: a mesma tecla com outros modificadores, depois teclas de função. No Windows
 * e no Linux, Ctrl+Alt com uma letra ou um algarismo é o AltGr, que escreve «€» e «@»: não se sugere.
 */
export function alternativas(
  shortcut: KeybindingShortcut,
  platform: NodeJS.Platform,
): ReadonlyArray<KeybindingShortcut> {
  const com = (key: string, modificadores: Partial<KeybindingShortcut>): KeybindingShortcut => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: false,
    ...modificadores,
  });
  const altGr = platform !== "darwin" && /^[a-z0-9]$/.test(shortcut.key);
  const original = acelerador(shortcut);
  return [
    ...(altGr ? [] : [com(shortcut.key, { ctrlKey: true, altKey: true })]),
    com(shortcut.key, { ctrlKey: true, shiftKey: true }),
    com(shortcut.key, { altKey: true, shiftKey: true }),
    com(shortcut.key, { ctrlKey: true, altKey: true, shiftKey: true }),
    com("f9", { ctrlKey: true, altKey: true }),
    com("f10", { ctrlKey: true, altKey: true }),
    com("f8", { ctrlKey: true, altKey: true }),
  ].filter(
    (candidata, index, todas) =>
      utilizavel(candidata, false) &&
      acelerador(candidata) !== original &&
      todas.findIndex((outra) => acelerador(outra) === acelerador(candidata)) === index,
  );
}
