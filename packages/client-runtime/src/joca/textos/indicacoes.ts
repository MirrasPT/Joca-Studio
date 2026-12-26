import { jocaSettingsGroup } from "../../state/joca-definicoes/grupos.ts";
import type { JocaSettingsGroupId, JocaSettingsText } from "../../state/joca-definicoes/tipos.ts";

type Place = readonly [group: JocaSettingsGroupId, page?: JocaSettingsText];

const same = (name: string): JocaSettingsText => ({ en: name, pt: name });
const GITHUB: Place = ["integrations-skills", same("GitHub")];
const TOOLS: Place = ["integrations-skills", { en: "Tools", pt: "Ferramentas" }];
const MACHINES: Place = ["machines", { en: "Machines", pt: "Máquinas" }];
const ACCESS: Place = ["machines", { en: "Sharing & access", pt: "Partilha e acesso" }];
const UPKEEP: Place = ["advanced", { en: "Maintenance", pt: "Manutenção" }];
const COMPUTER: Place = ["machines", { en: "Computer use", pt: "Utilização do computador" }];

/** Settings pages by the names messages still use, from before the groups. */
const OLD_PLACES: ReadonlyMap<string, Place> = new Map<string, Place>([
  ["source control & issues", GITHUB],
  ["source control", GITHUB],
  ["controlo de versões e issues", GITHUB],
  ["controlo de versões", GITHUB],
  ["integrations → devices", ["advanced", { en: "Emulators", pt: "Emuladores" }]],
  ["connections", ["integrations-skills"]],
  ["ligações", ["integrations-skills"]],
  ["tools", TOOLS],
  ["ferramentas", TOOLS],
  ["mcp", TOOLS],
  ["environments", MACHINES],
  ["ambientes", MACHINES],
  ["sharing & access", ACCESS],
  ["partilha e acesso", ACCESS],
  ["access", ACCESS],
  ["acesso", ACCESS],
  ["joca → computer use", COMPUTER],
  ["joca → utilização do computador", COMPUTER],
  ["joca on the computer", ["assistants"]],
  ["joca no computador", ["assistants"]],
  ["joca", ["assistants"]],
  ["voice", ["voice"]],
  ["voz", ["voice"]],
  ["snapshots", ["voice", same("SnapShots")]],
  ["providers", ["intelligence"]],
  ["fornecedores", ["intelligence"]],
  ["passwords", ["vault"]],
  ["palavras-passe", ["vault"]],
  ["threads", ["chats"]],
  ["chats", ["chats"]],
  ["labs", ["advanced", same("Labs")]],
  ["worktrees", ["advanced", same("Worktrees")]],
  ["maintenance", UPKEEP],
  ["manutenção", UPKEEP],
  ["storage", UPKEEP],
  ["armazenamento", UPKEEP],
  ["about", ["general", { en: "About", pt: "Acerca de" }]],
  ["acerca de", ["general", { en: "About", pt: "Acerca de" }]],
]);

const NAMES = [...OLD_PLACES.keys()]
  .sort((a, b) => b.length - a.length)
  .map((name) => name.replaceAll("→", "(?:→|->|>)"))
  .join("|");
// The end keeps today's "Voice and screen" and "Chats e projetos" from reading as the old names.
const TRAIL = new RegExp(
  `(Settings|Definições) (?:→|->|>) (${NAMES})(?![\\p{L}\\p{N}&])(?! (?:and (?:screen|projects|skills)|e (?:ecrã|projetos|skills)))( (?:of|de) )?`,
  "giu",
);

/** Points "Settings → Source control" and the like at where that page is now, in either language. */
export function currentSettingsTrail(text: string): string {
  if (!/Settings|Definições/i.test(text)) return text;
  return text.replace(
    TRAIL,
    (whole, settings: string, name: string, owner: string | undefined, at: number) => {
      const old = name.toLowerCase().replace(/->|>/g, "→");
      // "In Mac's Settings → Connections" is the page with the machines, not the accounts.
      const linked =
        (old === "connections" && /['’]s $/.test(text.slice(0, at))) ||
        (old === "ligações" && owner !== undefined);
      const place = linked ? MACHINES : OLD_PLACES.get(old);
      if (place === undefined) return whole;
      const language = settings.toLowerCase() === "settings" ? "en" : "pt";
      const [group, page] = place;
      return (
        [
          settings,
          jocaSettingsGroup(group).title[language],
          ...(page === undefined ? [] : [page[language]]),
        ].join(" → ") + (owner ?? "")
      );
    },
  );
}
