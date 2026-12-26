import { msg } from "gt-react-native";

/** What an assistant's page opens on its own screen, in the order it lists them. */
export const PARTES = [
  "instructions",
  "proactivity",
  "permissions",
  "accounts",
  "routines",
  "spend",
  "memory",
  "skills",
  "done-alone",
] as const;
export type Parte = (typeof PARTES)[number];

export const TITULO_DA_PARTE: Record<Parte, string> = {
  instructions: msg("Instructions"),
  proactivity: msg("When it may talk to you"),
  permissions: msg("What it may do"),
  accounts: msg("Accounts it may use"),
  routines: msg("Routines and alarms"),
  spend: msg("Assistant spend"),
  memory: msg("Memory"),
  skills: msg("Skills"),
  "done-alone": msg("What it did on its own"),
};
