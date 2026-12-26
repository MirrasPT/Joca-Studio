import {
  JOCA_SETTINGS_CATALOG,
  JOCA_SETTINGS_GROUPS,
  type JocaSettingsAccess,
} from "@t3tools/client-runtime/state/joca-definicoes";

import type { SettingsPath, SettingsSearchItem } from "~/components/settings/settingsSearch";
import { AREA_PAGES, GROUP_PAGES, settingsGroupPath, settingsPageHome } from "./paginas";

/** Everyday Portuguese words for rows whose own words are technical. */
export const EVERYDAY_TERMS: Readonly<Record<string, ReadonlyArray<string>>> = {
  keybindings: ["atalho", "atalhos", "teclas", "teclado", "combinação de teclas"],
  "dictation-shortcut-mode": ["atalho da voz", "tecla para falar", "ditar"],
  "snap-shot-enabled": ["prints", "print", "captura", "captura de ecrã", "screenshot", "foto"],
  "snap-shot-shortcut": ["atalho dos prints", "tecla para tirar print"],
  "time-format": ["horas", "relógio", "12 ou 24 horas"],
  language: ["língua", "idioma", "português", "inglês"],
  theme: ["tema", "cores", "aspeto", "escuro", "claro"],
  "color-scheme": ["modo escuro", "modo claro", "noite"],
  "default-model": ["modelo de origem", "que ia usa", "inteligência"],
  "default-permissions": ["permissões", "o que pode fazer sozinho", "aprovar"],
  providers: ["contas", "claude", "codex", "gemini", "entrar", "sair", "subscrição"],
  "thread-notifications": ["avisos", "notificações", "alertas", "som", "sino"],
  "scheduled-tasks": ["rotinas", "tarefas agendadas", "alarme", "horário", "repetir"],
  "voice-microphone": ["microfone", "micro", "entrada de som"],
  "speech-dictionary": ["dicionário", "nomes próprios", "palavras difíceis"],
  "speech-post-processing": ["limpeza", "limpar o texto", "pontuação", "corrigir a fala"],
  archive: ["arquivo", "conversas antigas", "recuperar chat", "apagados"],
  "storage-artifacts": ["espaço em disco", "limpar", "ficheiros antigos"],
  "network-access": ["acesso pela rede", "outros aparelhos", "wifi"],
  "remote-environments": ["computadores", "máquinas", "juntar computador", "telemóvel", "vps"],
  "joca-guide": ["guia", "primeira vez", "começar", "configurar de novo"],
  "joca-report": ["falha", "falhou", "erro", "avaria", "ajuda", "relatório"],
  "joca-outside-home": ["fora de casa", "telemóvel", "rede privada", "vpn", "tailscale"],
};

const both = ({ en, pt }: { readonly en: string; readonly pt: string }) => [en, pt];

/** The ten groups themselves, so a plain word like "cofre" always lands somewhere. */
export const GROUP_SEARCH_ITEMS: ReadonlyArray<SettingsSearchItem> = JOCA_SETTINGS_GROUPS.map(
  (group) => ({
    id: `group-${group.id}`,
    title: group.title.en,
    to: GROUP_PAGES[group.id][0]!.page,
    searchTerms: [group.title.pt, ...both(group.help), ...group.terms],
    destination: { to: settingsGroupPath(group.id), hash: "" },
  }),
);

const pageItem = (
  page: SettingsPath,
  title: string,
  ...searchTerms: ReadonlyArray<string>
): SettingsSearchItem => {
  const { group, anchor } = settingsPageHome(page);
  return {
    id: `page-${anchor}`,
    title,
    to: page,
    searchTerms,
    destination: { to: settingsGroupPath(group), hash: anchor },
  };
};

/** Pages whose rows are not search results of their own. */
export const PAGE_SEARCH_ITEMS: ReadonlyArray<SettingsSearchItem> = [
  pageItem("/settings/joca", "Startup", "open at login", "arranque", "abrir com o computador"),
  pageItem(
    "/settings/joca-proactivity",
    "Proactivity",
    "proatividade",
    "iniciativa",
    "falar sozinho",
  ),
  pageItem("/settings/joca-rules", "Rules", "regras", "permissões", "o que pode fazer"),
  pageItem("/settings/assistant-window", "Assistant window", "janela do assistente", "flutuante"),
  pageItem(
    "/settings/computer-use",
    "Computer use",
    "screen mouse keyboard",
    "controlo do computador",
    "rato",
    "usar o computador",
  ),
];

/** The areas' options. One that still needs setting up is found too: its section says how. */
export function areaSearchItems(access: JocaSettingsAccess): ReadonlyArray<SettingsSearchItem> {
  return JOCA_SETTINGS_CATALOG.flatMap((section) =>
    section.options
      .filter((option) => option.availability(access) !== "hidden")
      .map((option) => ({
        id: option.targetId,
        title: option.title.en,
        to: AREA_PAGES[section.area] ?? GROUP_PAGES[section.groupId][0]!.page,
        searchTerms: [
          option.title.pt,
          ...both(section.title),
          ...both(section.help),
          ...option.terms,
        ],
        destination: { to: settingsGroupPath(section.groupId), hash: option.targetId },
      })),
  );
}
