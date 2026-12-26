/**
 * Every setting the areas offer. An area only edits its own `joca-definicoes/<area>.ts`; navigation,
 * search and restore read from here.
 */
import { assertUniqueJocaKeys } from "@t3tools/contracts";

import { sections as assistentes } from "./assistentes.ts";
import { sections as audio } from "./audio.ts";
import { sections as avisos } from "./avisos.ts";
import { sections as cofre } from "./cofre.ts";
import { sections as controlo } from "./controlo.ts";
import { sections as definicoes } from "./definicoes.ts";
import { sections as ecra } from "./ecra.ts";
import { sections as gasto } from "./gasto.ts";
import { sections as github } from "./github.ts";
import { sections as ligacao } from "./ligacao.ts";
import { sections as live } from "./live.ts";
import { sections as memoria } from "./memoria.ts";
import { sections as rotinas } from "./rotinas.ts";
import { sections as skills } from "./skills.ts";
import { sections as tradutor } from "./tradutor.ts";
import { sections as virtual } from "./virtual.ts";
import { sections as vozFora } from "./vozFora.ts";
import type { JocaSettingsSection } from "./tipos.ts";

const AREAS = {
  assistentes,
  audio,
  avisos,
  cofre,
  controlo,
  definicoes,
  ecra,
  gasto,
  github,
  ligacao,
  live,
  memoria,
  rotinas,
  skills,
  tradutor,
  virtual,
  vozFora,
};

export type JocaSettingsArea = keyof typeof AREAS;

export interface JocaSettingsCatalogSection extends JocaSettingsSection {
  readonly area: JocaSettingsArea;
}

/** Throws on a repeated section, key or anchor, and on a text missing in either language. */
export function jocaSettingsCatalog<Area extends string>(
  areas: Readonly<Record<Area, ReadonlyArray<JocaSettingsSection>>>,
): ReadonlyArray<JocaSettingsSection & { readonly area: Area }> {
  const sections = (Object.keys(areas) as Area[]).flatMap((area) =>
    areas[area].map((section) => ({ ...section, area })),
  );
  const options = sections.flatMap((section) => section.options);
  assertUniqueJocaKeys(
    "settings section",
    sections.map(({ id }) => id),
  );
  assertUniqueJocaKeys(
    "settings key",
    options.map(({ key }) => key),
  );
  assertUniqueJocaKeys(
    "settings anchor",
    options.map(({ targetId }) => targetId),
  );
  for (const text of [
    ...sections.flatMap(({ title, help }) => [title, help]),
    ...options.map(({ title }) => title),
  ]) {
    if (!text.en.trim() || !text.pt.trim()) {
      throw new Error(`The settings text "${text.en || text.pt}" is missing a language.`);
    }
  }
  return [...sections].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export const JOCA_SETTINGS_CATALOG: ReadonlyArray<JocaSettingsCatalogSection> =
  jocaSettingsCatalog(AREAS);
