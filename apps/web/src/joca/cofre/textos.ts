// Joca Studio — U3: frases do cofre que dependem de um motivo vindo do processo principal.
// Sem `resolve`, saem em inglês.
import { msg, mSource } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { textoDoEcra } from "../i18n/texto";
import { motivoDoErro } from "./ponte";

const MOTIVOS: Readonly<Record<string, string>> = {
  indisponivel: msg("The system keychain is unavailable, so passwords can’t be saved or read."),
  ilegivel: msg("The saved passwords file couldn’t be read. It was left untouched."),
  corrompido: msg("The saved passwords file is damaged. It was left untouched."),
  gravacao: msg("Couldn’t write the saved passwords file."),
  "nao-encontrada": msg("This login no longer exists."),
  duplicada: msg("This site already has a login with that username."),
  expirada: msg("This offer expired. Sign in again to save the password."),
  cancelado: msg("Not confirmed, so the password stays hidden."),
  invalida: msg("The username or password is empty or too long."),
};

export const textoDoErro = (error: unknown, resolve: MessageResolver = mSource): string => {
  const { motivo, detalhe } = motivoDoErro(error);
  const conhecido = MOTIVOS[motivo];
  // The server's own reason is in English, and a notice is not translated on screen.
  return conhecido ? resolve(conhecido) : (textoDoEcra(detalhe) ?? resolve(msg("Unknown error")));
};

const PREENCHER: Readonly<Record<string, string>> = {
  noLogin: msg("No saved login for this page."),
  noField: msg("No password field on this page."),
  noPage: msg("The page changed before the login was filled."),
  timeout: msg("The page didn’t answer."),
  noTab: msg("This tab is closed."),
  unavailable: msg("The system keychain is unavailable, so passwords can’t be saved or read."),
};

export const textoDoPreenchimento = (reason: string, resolve: MessageResolver = mSource): string =>
  resolve(PREENCHER[reason] ?? msg("The login wasn’t filled."));
