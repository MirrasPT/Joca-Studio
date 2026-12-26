import { useAtomValue } from "@effect/atom-react";
import type { JocaDatabaseCopy } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT, useLocale } from "gt-react";

import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { environmentSummaries } from "../../state/presentation";
import { leituraDaMaquinaAtom } from "./dados";

const copiasAtom = Atom.make((get) => {
  const ligadas = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
  return get(environmentSummaries.identitiesAtom).flatMap(({ environmentId, label }) => {
    const retrato = ligadas.has(environmentId)
      ? get(leituraDaMaquinaAtom(environmentId))?.snapshot
      : null;
    const copia = retrato?.databaseCopy;
    // While the assistant from before is still coming in the copy stays, whatever its day.
    const porTrazer = retrato?.import != null && retrato.import.step !== "done";
    return copia ? [{ environmentId, maquina: label, copia, porTrazer }] : [];
  });
}).pipe(Atom.withLabel("joca:assistentes:copias-da-base"));

/** How to go back to the version from before the update, while its copy is kept. */
export function CopiaDaBase() {
  const copias = useAtomValue(copiasAtom);
  if (copias.length === 0) return null;
  return (
    <SettingsSection title={<T>Go back to the previous version</T>}>
      {copias.map(({ environmentId, ...copia }) => (
        <Copia key={environmentId} {...copia} />
      ))}
    </SettingsSection>
  );
}

function Copia(props: {
  readonly maquina: string;
  readonly copia: JocaDatabaseCopy;
  readonly porTrazer: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { copia, maquina } = props;
  const dia = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(iso));
  const base = copia.database.split(/[\\/]/u).at(-1) ?? copia.database;
  return (
    <SettingsRow
      title={gt`Copy from before the update, on ${{ machine: maquina }}`}
      description={
        props.porTrazer
          ? gt`Saved on ${{ saved: dia(copia.savedAt) }}. It stays until the assistant from before has come along, and at least until ${{ deleted: dia(copia.deleteAfter) }}.`
          : gt`Saved on ${{ saved: dia(copia.savedAt) }}. It is deleted on ${{ deleted: dia(copia.deleteAfter) }}.`
      }
    >
      <ol className="flex list-decimal flex-col gap-1.5 ps-5 text-xs text-muted-foreground">
        <li>
          <T>Close the app on that machine.</T>
        </li>
        <li>
          {gt`In the folder below, move ${{ file: base }}, ${{ wal: `${base}-wal` }} and ${{ shm: `${base}-shm` }} to another folder. The last two may not be there.`}
          <code className="block break-all select-all">
            {copia.database.slice(0, -base.length - 1)}
          </code>
        </li>
        <li>
          {gt`Copy this file there and name it ${{ file: base }}:`}
          <code className="block break-all select-all">{copia.file}</code>
        </li>
        <li>
          <T>Install the previous version of the app and open it.</T>
        </li>
      </ol>
      <p className="mt-2 text-xs text-muted-foreground">
        <T>What you did after the update is not in the copy.</T>
      </p>
    </SettingsRow>
  );
}
